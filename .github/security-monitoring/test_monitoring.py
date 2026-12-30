import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import monitor
from releases import (
    Actions, CI_WORKFLOW, MONITOR_WORKFLOW, PUBLISH_JOB, MonitoringError, previous_report,
    published_release, release_record,
)
from reporting import SCOPES, TRACKED, make_report, summary


COMMIT = "a" * 40
DIGESTS = {"backend": "sha256:" + "b" * 64, "frontend": "sha256:" + "c" * 64}
REPOSITORY = "example/project"
RELEASE = release_record(71, 1, COMMIT, DIGESTS)


def run(run_id=71, event="push", **overrides):
    return {
        "id": run_id, "run_attempt": 1, "head_sha": COMMIT, "head_branch": "main",
        "head_repository": {"full_name": REPOSITORY}, "event": event,
        "status": "completed", "conclusion": "success", **overrides,
    }


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.actions = Actions(REPOSITORY)

    def test_only_trusted_main_workflow_runs(self):
        payload = {"workflow_runs": [
            run(80, head_branch="topic"),
            run(79, head_repository={"full_name": "fork/project"}),
            run(78, event="workflow_dispatch"),
            run(77, conclusion="failure"),
            run(76, status="in_progress"),
            run(),
        ]}
        with patch.object(self.actions, "api", return_value=payload) as api:
            self.assertEqual(list(self.actions.successful_runs(CI_WORKFLOW, {"push"})), [run()])
        self.assertIn("&event=push", api.call_args.args[0])

    def test_latest_successful_publish_and_manifest(self):
        with (patch.object(self.actions, "successful_runs", return_value=[run(72), run()]),
              patch.object(self.actions, "api", side_effect=[
                  {"jobs": [{"name": PUBLISH_JOB, "conclusion": "skipped"}]},
                  {"jobs": [{"name": PUBLISH_JOB, "conclusion": "success"}]},
              ]),
              patch.object(self.actions, "artifact", return_value={"commit": COMMIT, **DIGESTS}) as artifact):
            self.assertEqual(published_release(self.actions, None, self.directory), RELEASE)
        self.assertEqual(artifact.call_args.args[:3], (71, "monitoring-release", "staging-release.json"))

    def test_expired_manifest_reuses_only_same_verified_attempt(self):
        with (patch.object(self.actions, "successful_runs", return_value=[run()]) as runs,
              patch.object(self.actions, "api", return_value={"jobs": [{"name": PUBLISH_JOB, "conclusion": "success"}]}),
              patch.object(self.actions, "artifact", return_value=None)):
            self.assertEqual(published_release(self.actions, {"release": RELEASE}, self.directory), RELEASE)
            with self.assertRaises(MonitoringError):
                published_release(self.actions, None, self.directory)
            runs.return_value = [run(73)]
            with self.assertRaises(MonitoringError):
                published_release(self.actions, {"release": RELEASE}, self.directory)
            runs.return_value = [run(run_attempt=2)]
            with self.assertRaises(MonitoringError):
                published_release(self.actions, {"release": RELEASE}, self.directory)
            runs.return_value = []
            self.assertEqual(published_release(self.actions, {"release": RELEASE}, self.directory), RELEASE)

    def test_bad_or_changed_release_evidence_fails_closed_and_new_attempt_can_publish(self):
        with (patch.object(self.actions, "successful_runs", return_value=[run()]) as runs,
              patch.object(self.actions, "api", return_value={"jobs": [{"name": PUBLISH_JOB, "conclusion": "success"}]}),
              patch.object(self.actions, "artifact") as manifest):
            for record in ({"commit": "b" * 40, **DIGESTS}, {"commit": COMMIT, **DIGESTS, "backend": "latest"}):
                manifest.return_value = record
                with self.assertRaises(MonitoringError):
                    published_release(self.actions, None, self.directory)
            manifest.return_value = {"commit": COMMIT, **DIGESTS, "backend": "sha256:" + "e" * 64}
            with self.assertRaises(MonitoringError):
                published_release(self.actions, {"release": RELEASE}, self.directory)
            runs.return_value = [run(run_attempt=2)]
            self.assertEqual(published_release(self.actions, {"release": RELEASE}, self.directory)["run_attempt"], 2)

    def test_previous_monitor_skips_current_and_missing_artifacts(self):
        report = {"schema_version": 1, "repository": REPOSITORY, "monitor_run_id": 88,
                  "release": RELEASE, "findings": []}
        with (patch.object(self.actions, "successful_runs", return_value=[
            run(90, "schedule"), run(89, "workflow_dispatch"), run(88, "schedule"),
        ]) as runs, patch.object(self.actions, "artifact", side_effect=[None, report]) as artifact):
            self.assertEqual(previous_report(self.actions, 90, self.directory), report)
        self.assertEqual(runs.call_args.args[0], MONITOR_WORKFLOW)
        self.assertEqual([call.args[0] for call in artifact.call_args_list], [89, 88])

    def test_missing_and_duplicate_artifacts(self):
        with patch.object(self.actions, "api", return_value={"artifacts": [
            {"name": "staging-release", "expired": True, "size_in_bytes": 15},
        ]}) as api:
            args = (71, "staging-release", "staging-release.json", self.directory, 1024)
            self.assertIsNone(self.actions.artifact(*args))
            entry = {"name": "staging-release", "expired": False, "size_in_bytes": 15}
            api.return_value = {"artifacts": [entry, entry]}
            with self.assertRaises(MonitoringError):
                self.actions.artifact(*args)


def vulnerability(identifier=TRACKED, fixed="", severity="CRITICAL", version="2.9.14"):
    return {"VulnerabilityID": identifier, "PkgName": "libxml2", "Severity": severity,
            "InstalledVersion": version, "FixedVersion": fixed, "Description": "SYNTHETIC_SENSITIVE_TEXT"}


class ReportingTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.paths = {scope: self.directory / f"{scope}.json" for scope in SCOPES}
        for scope in SCOPES:
            self.write(scope, [])

    def write(self, scope, results, artifact="artifact"):
        self.paths[scope].write_text(json.dumps(
            {"SchemaVersion": 2, "ArtifactName": artifact, "Results": results}
        ), encoding="utf-8")

    def report(self, baseline=None):
        return make_report(self.paths, REPOSITORY, COMMIT, RELEASE, 91, baseline,
                           {"updated_at": "2026-12-30T00:00:00+00:00"})

    def test_current_findings_changes_and_redaction(self):
        first_image = "ghcr.io/example/project-backend@sha256:" + "b" * 64
        self.write("backend", [{"Class": "os-pkgs", "Type": "debian", "Target": first_image,
                                "Vulnerabilities": [vulnerability(), vulnerability()]}], first_image)
        self.write("frontend", [{"Class": "os-pkgs", "Type": "alpine", "Target": "image",
                                 "Vulnerabilities": [vulnerability(severity="HIGH")]}])
        first = self.report()
        self.assertEqual(first["findings"][0]["change"], "baseline")
        self.assertEqual(first["counts"]["backend"], {"CRITICAL": 1})

        self.write("backend", [{"Class": "os-pkgs", "Type": "debian", "Target": "changed digest",
                                "Vulnerabilities": [vulnerability(fixed="2.9.15-1", version="2.9.14-2")]}])
        self.write("repository", [{
            "Type": "npm", "Target": "/repo/Backend/package-lock.json",
            "Vulnerabilities": [vulnerability("CVE-2026-1111", severity="LOW")],
            "Secrets": [{"Match": "SYNTHETIC_SENSITIVE_TEXT"}],
        }, {
            "Type": "dockerfile", "Target": "/repo/Backend/Dockerfile",
            "Misconfigurations": [
                {"ID": "DS001", "Status": "FAIL", "Severity": "HIGH",
                 "Message": "SYNTHETIC_SENSITIVE_TEXT",
                 "CauseMetadata": {"Code": {"Lines": [{"Content": "SYNTHETIC_SENSITIVE_TEXT"}]}}},
                {"ID": "DS002", "Status": "PASS", "Severity": "HIGH"},
            ],
        }])
        current = self.report(first)
        findings = current["findings"]
        self.assertEqual([item["change"] for item in findings if item["scope"] == "backend"], ["fix_available"])
        self.assertEqual([item["change"] for item in findings if item["scope"] == "frontend"], ["existing"])
        self.assertEqual([item["change"] for item in findings if item["scope"] == "repository"], ["new", "new"])
        self.assertEqual(current["tracked"][TRACKED]["backend"]["status"], "observed")
        self.assertIn("Fixes newly available · 1", summary(current))
        self.assertIn("LOW", summary(current))
        self.assertNotIn("SYNTHETIC_SENSITIVE_TEXT", json.dumps(current) + summary(current))

    def test_no_match_is_explicit_and_fixed_version_changes_are_detected(self):
        self.assertEqual(self.report()["tracked"][TRACKED]["frontend"]["status"], "not_observed")
        self.assertIn(TRACKED, summary(self.report()))
        self.write("backend", [{"Class": "os-pkgs", "Type": "debian",
                                "Vulnerabilities": [vulnerability(fixed="2.9.15-1")]}])
        first = self.report()
        self.write("backend", [{"Class": "os-pkgs", "Type": "debian",
                                "Vulnerabilities": [vulnerability(fixed="2.9.16-1")]}])
        self.assertEqual(self.report(first)["findings"][0]["change"], "fix_updated")

    def test_empty_and_malformed_scan_documents_are_distinct(self):
        self.assertEqual(self.report()["findings"], [])
        self.paths["frontend"].write_text("{}", encoding="utf-8")
        with self.assertRaises(MonitoringError):
            self.report()

    def test_fresh_database_is_required(self):
        path = self.directory / "metadata.json"
        now = datetime.now(timezone.utc)
        path.write_text(json.dumps({"UpdatedAt": now.isoformat(), "DownloadedAt": now.isoformat()}),
                        encoding="utf-8")
        self.assertEqual(monitor.database_metadata(path)["updated_at"], now.isoformat())
        path.write_text(json.dumps({"UpdatedAt": (now - timedelta(days=3)).isoformat(),
                                    "DownloadedAt": now.isoformat()}), encoding="utf-8")
        with self.assertRaises(MonitoringError):
            monitor.database_metadata(path)

    def test_command_failures_do_not_disclose_scanner_output_or_arguments(self):
        error = subprocess.CalledProcessError(1, ["trivy", "SYNTHETIC_SENSITIVE_TEXT"],
                                              stderr="SYNTHETIC_SENSITIVE_TEXT")
        with patch.object(monitor.subprocess, "run", side_effect=error):
            with self.assertRaisesRegex(MonitoringError, r"^Scan image failed\.$"):
                monitor.command(error.cmd, "Scan image")

    def test_scan_command_uses_digest_and_scoped_credentials(self):
        def fake_command(args, stage, **options):
            if "--download-db-only" in args:
                db = self.directory / "scanner/cache/db"
                db.mkdir(parents=True)
                now = datetime.now(timezone.utc).isoformat()
                (db / "metadata.json").write_text(
                    json.dumps({"UpdatedAt": now, "DownloadedAt": now}), encoding="utf-8",
                )

        with patch.object(monitor, "command", side_effect=fake_command) as command:
            paths, _ = monitor.scan(monitor.ROOT, self.directory, REPOSITORY, RELEASE, "fixture",
                                    "SYNTHETIC_SENSITIVE_TEXT")
        self.assertEqual(set(paths), set(SCOPES))
        scans = [call.args[0] for call in command.call_args_list]
        self.assertEqual(sum("--download-db-only" in args for args in scans), 1)
        self.assertTrue(any("--include-dev-deps" in args and "vuln,misconfig" in args for args in scans))
        remote = [args for args in scans if "--image-src" in args]
        self.assertEqual(len(remote), 2)
        for app, args in zip(("backend", "frontend"), remote):
            self.assertIn(f"ghcr.io/{REPOSITORY}-{app}@{RELEASE[app]}", args)
            self.assertIn("DOCKER_CONFIG=/credentials", args)
            self.assertIn("--skip-db-update", args)
        self.assertNotIn("SYNTHETIC_SENSITIVE_TEXT", str(scans))
        self.assertTrue(all("DOCKER_CONFIG=/credentials" not in args for args in scans if args not in remote))


if __name__ == "__main__":
    unittest.main()
