"""Report Trivy findings without publishing raw secret matches."""

from collections import Counter
import json
import os
from pathlib import Path
import sys


BLOCKING_SEVERITIES = {"HIGH", "CRITICAL"}
FINDING_LISTS = {
    "vulnerability": "Vulnerabilities",
    "misconfiguration": "Misconfigurations",
    "secret": "Secrets",
}


def markdown_cell(value):
    return str(value).replace("\n", " ").replace("\r", " ").replace("|", "\\|").replace("<", "&lt;")


def scan_summary(report_path):
    report = json.loads(report_path.read_text(encoding="utf-8"))
    if report.get("SchemaVersion") != 2 or "ArtifactName" not in report:
        raise ValueError(f"Unexpected Trivy report format in {report_path.name}.")

    counts = Counter()
    findings = []
    for result in report.get("Results") or []:
        for category, key in FINDING_LISTS.items():
            for item in result.get(key) or []:
                if item.get("Status") == "PASS":
                    continue
                severity = item.get("Severity", "UNKNOWN").upper()
                counts[severity] += 1
                if severity not in BLOCKING_SEVERITIES:
                    continue

                fixed = item.get("FixedVersion")
                blocks = category != "vulnerability" or bool(fixed)
                identifier = item.get("VulnerabilityID") or item.get("ID") or item.get("RuleID") or "unknown rule"
                location = item.get("PkgName") or result.get("Target") or "unknown target"
                installed = item.get("InstalledVersion")
                if installed:
                    location = f"{location} {installed}"
                status = f"Block. Fix in {fixed}" if fixed else "Block" if blocks else "Open. No fix reported"
                findings.append((severity, category, identifier, location, status, blocks))
    return counts, findings


def main(paths):
    if not paths:
        raise ValueError("At least one Trivy report is required.")

    lines = ["## Trivy security gate", ""]
    total_blocks = 0
    for name in paths:
        report_path = Path(name)
        counts, findings = scan_summary(report_path)
        blocked = sum(row[-1] for row in findings)
        total_blocks += blocked
        counts_text = ", ".join(f"{severity}: {count}" for severity, count in sorted(counts.items())) or "none"
        lines.extend([f"### {report_path.stem}", "", f"Findings by severity — {counts_text}. Blocking — {blocked}.", ""])
        if findings:
            lines.extend(["| Severity | Type | ID | Target or package | Decision |", "| --- | --- | --- | --- | --- |"])
            for row in findings:
                lines.append("| " + " | ".join(markdown_cell(value) for value in row[:-1]) + " |")
            lines.append("")

    summary = "\n".join(lines) + "\n"
    if summary_path := os.environ.get("GITHUB_STEP_SUMMARY"):
        with Path(summary_path).open("a", encoding="utf-8") as output:
            output.write(summary)
    else:
        print(summary, end="")
    print(f"Trivy gate result: {total_blocks} blocking finding(s).")
    return int(total_blocks > 0)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
