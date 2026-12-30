"""Build a weekly report from allowlisted Trivy fields and compare retained snapshots."""

from collections import Counter, defaultdict
import re

from releases import APPS, MonitoringError, read_json


TRACKED = "CVE-2026-6653"
SCOPES = (*APPS, "repository", "kubernetes-rendered")
SEVERITIES = ("CRITICAL", "HIGH", "MEDIUM", "LOW", "UNKNOWN")
FINDING_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}")
METADATA = re.compile(r"[A-Za-z0-9@._/+:~% ()\[\],=<>!\-]{1,300}")


def metadata(value, fallback=""):
    if not isinstance(value, str):
        return fallback
    value = value.removeprefix("/repo/").removeprefix("/work/kubernetes/")
    return value if METADATA.fullmatch(value) else fallback


def finding_id(value):
    if not isinstance(value, str) or not FINDING_ID.fullmatch(value):
        raise MonitoringError("Trivy reported an invalid finding identifier.")
    return value


def report_findings(path, scope):
    document = read_json(path, 64 * 1024**2)
    if document.get("SchemaVersion") != 2 or not isinstance(document.get("ArtifactName"), str):
        raise MonitoringError("Trivy report schema is unsupported.")
    for result in document.get("Results") or []:
        ecosystem = metadata(result.get("Type"), "unknown")
        target = (ecosystem if result.get("Class") == "os-pkgs"
                  else metadata(result.get("Target"), "unknown"))
        for item in result.get("Vulnerabilities") or []:
            severity = item.get("Severity")
            fixed = item.get("FixedVersion") or ""
            if not isinstance(fixed, str) or (fixed and not metadata(fixed)):
                raise MonitoringError("Trivy reported an invalid fixed version.")
            yield {
                "scope": scope, "kind": "vulnerability", "target": target, "ecosystem": ecosystem,
                "id": finding_id(item.get("VulnerabilityID")),
                "severity": severity if severity in SEVERITIES else "UNKNOWN",
                "package": metadata(item.get("PkgName"), "unknown"),
                "package_path": metadata(item.get("PkgPath")),
                "installed_version": metadata(item.get("InstalledVersion")),
                "fixed_versions": fixed,
            }
        for item in result.get("Misconfigurations") or []:
            if item.get("Status") != "FAIL":
                continue
            severity = item.get("Severity")
            yield {
                "scope": scope, "kind": "misconfiguration", "target": target, "ecosystem": ecosystem,
                "id": finding_id(item.get("ID") or item.get("AVDID")),
                "severity": severity if severity in SEVERITIES else "UNKNOWN",
            }


def identity(item):
    return (item["scope"], item["kind"], item["target"], item["ecosystem"], item["id"],
            item.get("package", ""), item.get("package_path", ""))


def compare(findings, baseline):
    previous = defaultdict(list)
    if baseline is not None:
        for item in baseline["findings"]:
            previous[identity(item)].append(item)

    for item in findings:
        if baseline is None:
            item["change"] = "baseline"
            continue
        matches = previous[identity(item)]
        if not matches:
            item["change"] = "new"
            continue

        item["change"] = "existing"
        if not item.get("fixed_versions"):
            continue

        # Prefer the same installed version when several copies of a package share a target.
        same_version = [old for old in matches if old.get("installed_version") == item["installed_version"]]
        old_fixes = {old.get("fixed_versions") for old in same_version or matches}
        if not any(old_fixes):
            item["change"] = "fix_available"
        elif item["fixed_versions"] not in old_fixes:
            item["change"] = "fix_updated"


def make_report(paths, repository, source_commit, release, run_id, baseline, db):
    findings = [item for scope in SCOPES for item in report_findings(paths[scope], scope)]
    # Multiple scan results may repeat identical package occurrences or configuration checks.
    findings = list({tuple(item.items()): item for item in findings}.values())
    compare(findings, baseline)
    findings.sort(key=lambda item: (SEVERITIES.index(item["severity"]), *identity(item),
                                   item.get("installed_version", "")))
    tracked = {app: [item for item in findings if item["scope"] == app and item["id"] == TRACKED
                     and item["kind"] == "vulnerability"] for app in APPS}
    return {
        "schema_version": 1, "repository": repository, "source_commit": source_commit,
        "release": release, "monitor_run_id": run_id, "trivy_database": db,
        "baseline_run_id": baseline["monitor_run_id"] if baseline is not None else None,
        "counts": {scope: dict(Counter(item["severity"] for item in findings if item["scope"] == scope))
                   for scope in SCOPES},
        "tracked": {TRACKED: {app: {"status": "observed" if rows else "not_observed", "findings": rows}
                              for app, rows in tracked.items()}},
        "findings": findings,
    }


def summary(report):
    release = report["release"]
    base_url = f"https://github.com/{report['repository']}/actions/runs"
    lines = [
        "## Weekly security monitoring", "",
        f"- Repository checkout `{report['source_commit']}`",
        f"- Published image commit `{release['commit']}` ([CI release]({base_url}/{release['run_id']}))",
        *[f"- {app} image `{release[app]}`" for app in APPS],
        f"- Trivy vulnerability database updated `{report['trivy_database']['updated_at']}`",
        "",
    ]
    baseline = report["baseline_run_id"]
    if baseline is None:
        lines.extend(["This run establishes the initial baseline for comparison.", ""])
    else:
        lines.extend([f"Compared with the [previous available monitoring run]({base_url}/{baseline}).", ""])

    lines.extend(["| Scope | Critical | High | Medium | Low | Unknown |",
                  "| --- | ---: | ---: | ---: | ---: | ---: |"])
    for scope in SCOPES:
        counts = report["counts"][scope]
        totals = " | ".join(str(counts.get(severity, 0)) for severity in SEVERITIES)
        lines.append(f"| {scope} | {totals} |")

    def row(item):
        columns = (item["scope"], item["kind"], item["severity"], item["id"], item.get("package", item["target"]),
                   item.get("installed_version") or "—", item.get("fixed_versions") or "—", item["change"])
        return "| " + " | ".join(f"`{value}`" for value in columns) + " |"

    table = ["| Scope | Kind | Severity | Finding | Package or target | Installed | Fixed versions | Change |",
             "| --- | --- | --- | --- | --- | --- | --- | --- |"]
    lines.extend(["", f"### Tracked advisory {TRACKED}", "",
                  "[Debian libxml2 security tracker](https://security-tracker.debian.org/tracker/CVE-2026-6653)", ""])
    for app, entry in report["tracked"][TRACKED].items():
        if entry["findings"]:
            lines.extend([*table, *(row(item) for item in entry["findings"]), ""])
        else:
            lines.extend([f"- {app} · No matching Trivy finding in this scan.", ""])
    lines.extend(["Confirm the vendor fix and rebuilt image before clearing the public deployment blocker.", ""])

    changes = {"new", "fix_available", "fix_updated"}
    counts = Counter(item["change"] for item in report["findings"])
    lines.extend(["### Changes and priority findings", "",
                  f"New findings · {counts['new']}  |  Fixes newly available · {counts['fix_available']}"
                  f"  |  Fix versions changed · {counts['fix_updated']}", ""])
    # Surface changes even at low severity, then retain space for open high and critical findings.
    changed = [item for item in report["findings"] if item["change"] in changes]
    priority = [item for item in report["findings"] if item["change"] not in changes
                and item["severity"] in {"CRITICAL", "HIGH"}]
    selected = changed[:30] + priority[:20]
    if selected:
        lines.extend([*table, *(row(item) for item in selected), ""])
    lines.extend(["Download the `security-monitoring` artifact for every finding and its comparison status.", ""])
    return "\n".join(lines)
