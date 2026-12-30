# Weekly security monitoring

The **Security monitoring** workflow scans on Mondays at 04:23 UTC and on manual dispatch from `main`. It reads GitHub Actions and GHCR with the job token. Its job summary and downloadable JSON report are for triage. The existing CI publication gate and private deployment approvals remain in effect. [GitHub workflow scheduling and dispatch](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)

## Scope and release selection

- The workflow finds the newest successful push-to-`main` run of this repository's CI/CD workflow with a successful image publication job. It checks the release artifact's commit against the run and accepts a SHA-256 digest for each image. Registry scans use those digests and the Linux AMD64 platform.
- CI retains the small `monitoring-release` digest record for 30 days. Earlier runs can supply the same schema via their `staging-release` artifact. Each monitoring report carries the verified release record forward when the original artifact expires. A newer CI publication with missing or invalid evidence fails visibly. If all usable records expire, restore the approved release evidence or wait for a new successful main publication before rerunning monitoring.
- Trivy downloads a fresh vulnerability database into ephemeral runner storage once per job. Monitoring rejects stale database metadata and records the database timestamp. It scans published image packages and image configuration, source dependency lockfiles including development dependencies, supported repository configuration including Dockerfiles and Kubernetes, and both rendered Kustomize overlays. The report names the source commit and image release separately because fixes on `main` may not have been published yet. [Trivy database options](https://trivy.dev/docs/latest/configuration/db/)
- The comparison uses the newest available successful monitoring snapshot from this workflow on `main`. The first run establishes a baseline. A **new** finding is a new occurrence in the scanned scope, target, package, and package path. A **fix available** change means Trivy previously reported the same occurrence without a fixed version and now lists one. **Fix updated** means its reported fix version changed. Changes can reflect advisory updates, source changes, or a newly published image.

## Review the reports

1. Open **Actions → Security monitoring** and select the latest completed run. An operational failure means that run produced no usable baseline. Check whether the release evidence expired, package read access changed, the database is stale, or Trivy or the registry is unavailable.
2. In the job summary, confirm the source commit, CI release link, both digests, and database timestamp. Review the tracked libxml2 advisory, the severity totals, and the table of new changes and open high or critical findings.
3. Download the `security-monitoring` artifact for `security-report.json`. It contains every reported vulnerability and failed configuration check with severity, scope, package metadata, fix status, and comparison state. Reports contain allowlisted metadata. Raw scanner logs and JSON, secret matches, source snippets, and registry credentials stay out of reports and artifacts.
4. Check **CVE-2026-6653** on each published image. A reported fix version is a cue to verify that the vendor provides it for the image's Debian release. If the finding disappears, verify the installed version or package removal independently. Keep the public deployment blocker open until the supported image is remediated and rescanned. [Debian libxml2 tracker](https://security-tracker.debian.org/tracker/CVE-2026-6653)

## Prioritize and fix

- Triage exploitable or exposed critical and high findings first. Confirm affected versions, runtime reachability, and the operating-system vendor advisory. Prioritize an available fix, keep unfixed issues tracked, and preserve the private deployment boundary.
- For npm findings, update the dependency and lockfile in the affected app, using a transitive fix from the upstream dependency when available. For OS packages, update the supported Docker base or pick up its fixed packages in a rebuild. Review the packages in the resulting image and rerun the Chromium sandbox and private renderer checks if the backend base changes.
- For repository, Docker, or Kubernetes misconfigurations, update the relevant manifest and run the existing CI regressions. After review and a successful main publish, run monitoring again and verify the replacement digests. Promote those digests through the existing approved private staging process.
- Dependabot proposes weekly updates for npm under `/Backend` and `/Frontend`, Docker bases in both Dockerfile directories, and GitHub Actions. Review each PR through normal CI and approval. Dependabot covers supported manifest references. Monitor OS packages installed by Dockerfile commands and scanner pins in scripts through the workflow and manual review. [Dependabot ecosystem support](https://docs.github.com/en/code-security/reference/supply-chain-security/supported-ecosystems-and-repositories)

## Usage, retention and plan requirements

The monitor uses one standard Linux runner, reuses one database download across scans, and stores one compressed report for 21 days. CI retains only an additional small digest manifest for monitoring. Repository or organization retention limits can shorten the comparison window. The job uses GitHub Actions summaries and artifacts and Dependabot version updates. It requires no paid GitHub security add-on. Standard runners are free for public repositories. In private repositories, check the included Actions minutes and storage before enabling workflows or dispatching additional scans. Optional GitHub Code Scanning integration via SARIF requires GitHub Code Security for eligible private or internal repositories and is outside this setup. [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions) · [GitHub Code Scanning availability](https://docs.github.com/en/code-security/concepts/code-scanning/code-scanning)

## Verify after the workflow reaches main

1. Select **Actions → Security monitoring → Run workflow** on `main`. Allow the token's read access to the repository's GHCR packages if the packages are private.
2. Confirm that the job summary names a successful CI publication, lists both immutable digests, and reports a fresh Trivy database and a CVE-2026-6653 status. Download the JSON artifact and inspect the `release`, `trivy_database`, `tracked`, and `findings` fields.
3. On the next scheduled run, check the comparison link and the new and fix-availability counts. In public repositories, GitHub can disable the schedule after 60 days of repository inactivity. Re-enable it from Actions when appropriate. [GitHub schedule behavior](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)

Run the dependency-free monitor tests locally with PowerShell.

```powershell
python -B -m unittest discover -s .github/security-monitoring -p 'test_*.py' -v
```
