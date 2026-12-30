"""Resolve published GHCR digests from trusted Actions workflow artifacts."""

import json
import re
import subprocess


APPS = ("backend", "frontend")
CI_WORKFLOW = "ci-cd.yml"
MONITOR_WORKFLOW = "security-monitoring.yml"
REPORT_ARTIFACT = "security-monitoring"
PUBLISH_JOB = "Publish verified images to GHCR"
RELEASE_ARTIFACTS = ("monitoring-release", "staging-release")
SHA = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")


class MonitoringError(Exception):
    """An operational error safe to show in an Actions log."""


def read_json(path, max_bytes):
    try:
        with path.open("rb") as stream:
            data = stream.read(max_bytes + 1)
        if len(data) > max_bytes:
            raise ValueError
        obj = json.loads(data)
        if not isinstance(obj, dict):
            raise ValueError
        return obj
    except (OSError, ValueError):
        raise MonitoringError(f"Missing, malformed or oversized {path.name}.") from None


def valid_ref(pattern, value):
    return isinstance(value, str) and bool(pattern.fullmatch(value))


def release_record(run_id, attempt, commit, digests):
    if (type(run_id) is not int or run_id <= 0 or type(attempt) is not int or attempt <= 0
            or not valid_ref(SHA, commit)
            or any(not valid_ref(DIGEST, digests.get(app)) for app in APPS)):
        raise MonitoringError("Invalid release commit or digest pair.")
    return {"run_id": run_id, "run_attempt": attempt, "commit": commit, **{app: digests[app] for app in APPS}}


class Actions:
    def __init__(self, repository):
        if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository):
            raise MonitoringError("Invalid GitHub repository name.")
        self.repository = repository

    def gh(self, *args):
        try:
            return subprocess.run(["gh", *args], check=True, capture_output=True, text=True).stdout
        except (OSError, subprocess.CalledProcessError):
            raise MonitoringError("GitHub Actions lookup or artifact download failed.") from None

    def api(self, path):
        try:
            response = json.loads(self.gh("api", f"repos/{self.repository}/actions/{path}"))
            if not isinstance(response, dict):
                raise ValueError
            return response
        except ValueError:
            raise MonitoringError("GitHub Actions returned invalid JSON.") from None

    def successful_runs(self, workflow, events):
        # The workflow-specific endpoint scopes the workflow. Validate run metadata before trusting artifacts.
        query = "branch=main&status=success&per_page=30"
        if events == {"push"}:
            query += "&event=push"
        runs = self.api(f"workflows/{workflow}/runs?{query}")["workflow_runs"]
        for run in runs:
            if (run.get("head_branch") == "main"
                    and (run.get("head_repository") or {}).get("full_name") == self.repository
                    and run.get("event") in events and run.get("status") == "completed"
                    and run.get("conclusion") == "success"):
                yield run

    def artifact(self, run_id, name, filename, directory, max_bytes):
        items = self.api(f"runs/{run_id}/artifacts?name={name}")["artifacts"]
        available = [item for item in items if item.get("name") == name and item.get("expired") is False]
        if not available:
            return None
        if len(available) != 1 or not 0 < available[0].get("size_in_bytes", 0) <= max_bytes:
            raise MonitoringError("Unexpected Actions artifact size or count.")
        folder = directory / name
        folder.mkdir()
        self.gh("run", "download", str(run_id), "--repo", self.repository,
                "--name", name, "--dir", str(folder))
        return read_json(folder / filename, max_bytes)


def previous_report(actions, current_run, directory):
    for run in actions.successful_runs(MONITOR_WORKFLOW, {"schedule", "workflow_dispatch"}):
        if run["id"] == current_run:
            continue
        report = actions.artifact(run["id"], REPORT_ARTIFACT, "security-report.json", directory, 16 * 1024**2)
        if report is None:
            continue
        if (report.get("schema_version") != 1 or report.get("repository") != actions.repository
                or report.get("monitor_run_id") != run["id"] or not isinstance(report.get("findings"), list)):
            raise MonitoringError("Unexpected monitoring baseline provenance or format.")
        release = report.get("release")
        if not isinstance(release, dict):
            raise MonitoringError("Missing release metadata in the monitoring baseline.")
        release_record(release.get("run_id"), release.get("run_attempt"), release.get("commit"), release)
        return report
    return None


def published_release(actions, baseline, directory):
    previous = baseline["release"] if baseline else None
    for run in actions.successful_runs(CI_WORKFLOW, {"push"}):
        run_id = run["id"]
        jobs = actions.api(f"runs/{run_id}/jobs?filter=latest&per_page=100")["jobs"]
        if not any(job.get("name") == PUBLISH_JOB and job.get("conclusion") == "success" for job in jobs):
            continue
        commit = run["head_sha"]
        attempt = run["run_attempt"]
        same_attempt = previous and (previous["run_id"], previous["run_attempt"]) == (run_id, attempt)
        manifest = None
        for artifact_name in RELEASE_ARTIFACTS:
            manifest = actions.artifact(run_id, artifact_name, "staging-release.json", directory, 32 * 1024)
            if manifest is not None:
                break
        if manifest is not None:
            if manifest.get("commit") != commit:
                raise MonitoringError("Release manifest commit does not match its CI run.")
            release = release_record(run_id, attempt, commit, manifest)
            if same_attempt and previous != release:
                raise MonitoringError("Release digests changed for a previously monitored CI run attempt.")
            return release
        if same_attempt and previous["commit"] == commit:
            return previous
        raise MonitoringError("The newest published CI release has no usable digest record. Restore release evidence.")
    if previous:
        # Actions retention may remove the original run. A trusted monitor snapshot carries its verified record.
        return previous
    raise MonitoringError("No verified publication or retained monitoring baseline is available.")
