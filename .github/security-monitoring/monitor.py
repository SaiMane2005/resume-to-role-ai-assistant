"""Run the security monitoring job without publishing raw scanner output."""

from base64 import b64encode
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
from tempfile import TemporaryDirectory

from releases import (
    APPS, SHA, Actions, MonitoringError, previous_report, published_release, read_json, valid_ref,
)
from reporting import make_report, summary


ROOT = Path(__file__).resolve().parents[2]


def command(args, stage, **options):
    try:
        return subprocess.run(args, check=True, text=True, stderr=subprocess.PIPE, **options)
    except (OSError, subprocess.CalledProcessError):
        # Registry responses and scanner errors can contain sensitive paths or content.
        raise MonitoringError(f"{stage} failed.") from None


def database_metadata(path):
    data = read_json(path, 64 * 1024)
    try:
        updated = datetime.fromisoformat(data["UpdatedAt"].replace("Z", "+00:00"))
        downloaded = datetime.fromisoformat(data["DownloadedAt"].replace("Z", "+00:00"))
        now = datetime.now(timezone.utc)
        if not now - timedelta(hours=48) <= updated <= now + timedelta(minutes=5):
            raise ValueError
        if not now - timedelta(hours=1) <= downloaded <= now + timedelta(minutes=5):
            raise ValueError
    except (AttributeError, KeyError, TypeError, ValueError):
        raise MonitoringError("Trivy did not provide fresh vulnerability database metadata.") from None
    return {"updated_at": updated.isoformat(), "downloaded_at": downloaded.isoformat()}


def scan(root, work, repository, release, actor="", token=""):
    # Reuse the immutable scanner pin already approved for the existing CI security gate.
    image = runpy.run_path(str(root / ".github/ci/scan-images.py"))["TRIVY"]
    scanner = work / "scanner"
    scanner.mkdir()
    (scanner / "trivy.yaml").write_text("{}\n", encoding="utf-8")
    rendered = scanner / "kubernetes"
    rendered.mkdir()
    for overlay in ("staging", "test"):
        with (rendered / f"{overlay}.yaml").open("w", encoding="utf-8") as stream:
            command(["kubectl", "kustomize", str(root / "k8s/overlays" / overlay)],
                    f"Render Kubernetes {overlay}", stdout=stream)

    def trivy(stage, *args, credentials=None):
        docker = ["docker", "run", "--rm", "--mount", f"type=bind,source={scanner},target=/work"]
        if hasattr(os, "getuid"):
            docker += ["--user", f"{os.getuid()}:{os.getgid()}"]
        if args[0] == "fs":
            docker += ["--mount", f"type=bind,source={root},target=/repo,readonly"]
        if credentials:
            docker += ["--mount", f"type=bind,source={credentials},target=/credentials,readonly",
                       "--env", "DOCKER_CONFIG=/credentials"]
        command([*docker, image, "--cache-dir", "/work/cache", "--config", "/work/trivy.yaml",
                 "--timeout", "5m", "--quiet", *args], stage, stdout=subprocess.PIPE)

    trivy("Download Trivy vulnerability database", "image", "--download-db-only")
    db = database_metadata(scanner / "cache/db/metadata.json")
    settings = ("--format", "json", "--exit-code", "0", "--ignorefile", "/dev/null")
    trivy("Scan source dependencies, Docker and repository configuration",
          "fs", *settings, "--skip-db-update", "--scanners", "vuln,misconfig", "--include-dev-deps",
          "--skip-dirs", "/repo/.git", "--output", "/work/repository.json", "/repo")
    trivy("Scan rendered Kubernetes manifests", "config", *settings, "--skip-check-update",
          "--output", "/work/kubernetes-rendered.json", "/work/kubernetes")

    credentials = None
    if token:
        credentials = work / "docker-config"
        credentials.mkdir(mode=0o700)
        # Scope credentials to GHCR and avoid relying on the host Docker credential helper.
        auth = b64encode(f"{actor}:{token}".encode()).decode("ascii")
        (credentials / "config.json").write_text(
            json.dumps({"auths": {"ghcr.io": {"auth": auth}}}), encoding="utf-8",
        )
    for app in APPS:
        reference = f"ghcr.io/{repository.lower()}-{app}@{release[app]}"
        trivy(f"Scan published {app} digest", "image", *settings, "--skip-db-update",
              "--skip-check-update", "--image-src", "remote", "--platform", "linux/amd64",
              "--scanners", "vuln", "--image-config-scanners", "misconfig",
              "--output", f"/work/{app}.json", reference, credentials=credentials)
    paths = {name: scanner / f"{name}.json" for name in (*APPS, "repository", "kubernetes-rendered")}
    return paths, db


def main():
    actions = Actions(os.environ["GITHUB_REPOSITORY"])
    run_id = int(os.environ["GITHUB_RUN_ID"])
    commit = os.environ["GITHUB_SHA"]
    if run_id <= 0 or not valid_ref(SHA, commit):
        raise MonitoringError("Invalid monitoring run metadata.")
    directory = Path(os.environ["RUNNER_TEMP"])
    report_path = directory / "security-report.json"
    with TemporaryDirectory(prefix="security-monitoring-", dir=directory) as scratch:
        work = Path(scratch)
        baseline = previous_report(actions, run_id, work)
        release = published_release(actions, baseline, work)
        paths, db = scan(ROOT, work, actions.repository, release, os.environ["GITHUB_ACTOR"], os.environ["GH_TOKEN"])
        report = make_report(paths, actions.repository, commit, release, run_id, baseline, db)
        report_path.write_text(json.dumps(report, separators=(",", ":")) + "\n", encoding="utf-8")
        with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a", encoding="utf-8") as output:
            output.write(summary(report))


if __name__ == "__main__":
    try:
        main()
    except MonitoringError as error:
        print(error, file=sys.stderr)
        sys.exit(1)
    except (AttributeError, KeyError, OSError, TypeError, ValueError, subprocess.SubprocessError):
        print("Security monitoring failed due to invalid scan data or runner configuration.", file=sys.stderr)
        sys.exit(1)
