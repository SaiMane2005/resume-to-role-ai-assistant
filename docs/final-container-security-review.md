# Final container security review

Reviewed January 1, 2027 on Linux AMD64 containers. The starting point is CI/CD workflow #19 for commit `68099332192d7c83b0b89b3b82d7c2cf34977d84`. The [December container review](container-security-review.md) covers the earlier migration from Bookworm and full Chromium to Trixie and Chromium Headless Shell.

## CVE-2026-6653 and package availability

Debian describes a use-after-free in libxml2's internal DTD parsing that can cause denial of service when an affected parser processes crafted XML. Debian rates the issue minor and marks Trixie `no-dsa`. Trivy uses the Debian Tracker for affected versions and NVD for the critical severity. The current signed AMD64 Trixie candidate is `2.12.7+dfsg+really2.9.14-2.1+deb13u3`, built from the 2.9.14 codebase. Debian also lists the Trixie security-pocket version `...+deb13u1` and current Bookworm packages as affected. The tracker lists a fix in Forky and Sid, which currently carry `2.15.4+dfsg-1`. The Trixie point update addressed other libxml2 advisories. An APT upgrade simulation using current signed stable indexes found zero upgrades in the existing backend image. [Debian CVE record](https://security-tracker.debian.org/tracker/CVE-2026-6653) · [Trixie point update](https://lists.debian.org/debian-release/2026/06/msg00160.html)

The installed dependency chain is `chromium-headless-shell → libgbm1 → mesa-libgallium → libllvm19 → libxml2`. The Chromium executable links to `libgbm.so.1`. Debian requires the entire package chain to keep this Chromium build installed. The application uses PDF.js via `pdf-parse` for resume text extraction, the Gemini SDK for structured output, and Puppeteer to render that output. The application code does not call the Debian libxml2 library directly. [Chromium package](https://packages.debian.org/trixie/chromium-headless-shell) · [Debian LLVM package](https://packages.debian.org/trixie/libllvm19)

| Option | Result |
| --- | --- |
| Update from signed Trixie repositories | The installed `libxml2` version is the newest candidate and is still affected. |
| Remove the package | APT's simulated removal also removed Chromium Headless Shell, LLVM and Mesa dependencies. |
| Install Trixie Backports `libxml2-16` | This package contains newer code under a different library ABI. The simulated replacement still removed Chromium Headless Shell and its graphics stack. |
| Upgrade Mesa from Backports and replace libxml2 | APT could not resolve the transaction. The newer Mesa package still depends on `libllvm19`, which requires the original `libxml2` package. |
| Use a testing/unstable package, custom rebuild, or different browser distribution | These would require validation of a different dependency stack, security update lifecycle and scanner coverage. This review did not verify a supported replacement that preserves the browser and deployment contracts. |

[Stable libxml2 file list](https://packages.debian.org/trixie/amd64/libxml2/filelist) · [Trixie Backports libxml2-16](https://packages.debian.org/trixie-backports/libxml2-16) · [Trixie Backports Mesa dependencies](https://packages.debian.org/trixie-backports/amd64/mesa-libgallium)

## Before and after

| Scope | Scan | Critical | High | Medium | Low | Unknown | Blocking |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Backend | CI/CD #19 | 1 | 74 | 169 | 129 | 28 | 0 |
| Backend | Fresh rebuild | 1 | 74 | 169 | 129 | 28 | 0 |
| Frontend | CI/CD #19 and fresh scan of the published image | 0 | 0 | 1 | 0 | 0 | 0 |
| Frontend | Fresh rebuild | 0 | 0 | 1 | 0 | 0 | 0 |
| Filesystem | CI/CD #19 | 0 | 0 | 2 | 9 | 0 | 0 |
| Filesystem | Fresh review | 0 | 0 | 2 | 9 | 0 | 0 |

The fresh scans used the workflow's Trivy 0.77.0 image, the official vulnerability database published December 31, 2026 at 07:08 UTC and the current checks bundle. The scans retained the workflow's vulnerability, secret and configuration checks. The existing gate passed with zero blocking findings. It blocks HIGH or CRITICAL vulnerabilities with a reported fix and HIGH or CRITICAL secrets or misconfigurations. Open vulnerabilities remain visible.

The published backend digest is `sha256:eb04617710a5ed243488c38be5649ded0f20f755dbfb338557aada91e8fa63b3`. Its installed inventory matched every package and version in the 184-package rebuild. The backend comparison uses the supplied #19 results because Docker omitted the published image's layers from its archive and the direct registry rescan timed out. The fresh backend archive is the local rebuild with image digest `sha256:9df8ed3d472f7bf18ba789f1cc4fd6ba9be07ef602001b815520c41e3fdb4617`.

The frontend's medium finding is inherited image build history rule DS-0013. Both the published frontend at `sha256:39949727dea9b64a984e9ce3c3ae4672840aa8829ae141227d22165dde4bc93b` and local rebuild at `sha256:1b8593a9d4935de65a0b1a03e488a59c12c7159cb27ffe28f9891422a69043f9` had zero reported vulnerabilities. Docker Hub timed out resolving the frontend base. The local trial used Nginx's official GHCR mirror and one signed Alpine package index refresh. The trial changed no tracked build files and showed no security finding reduction. [NGINX Unprivileged image registries](https://github.com/nginx/docker-nginx-unprivileged#supported-image-registries-and-platforms)

The filesystem findings are Kubernetes configuration checks. The two medium entries flag the base manifests' CI image tags. The staging overlay sets image digests. The low entries flag UID and GID values at or below 10,000 and namespace fields filled by overlays. Both overlays render, and strict server-side validation passed for staging. No vulnerabilities or secret matches were reported in the filesystem scan.

## High-severity inventory

The 74 backend HIGH entries represent 36 distinct CVEs across 17 Debian source packages. The current Debian Security Tracker feed lists each as open for Trixie. Trivy has no fixed version for any of them. Thirty-six entries are four util-linux advisories repeated across nine binary packages, including essential utilities and their libraries. The browser's dependency set contributes XML, SQLite, rendering and multimedia libraries. Removing core base packages or Chromium libraries was outside the set of compatible fixes. [Debian Security Tracker data](https://security-tracker.debian.org/tracker/data/json)

| Debian source | High entries | Advisory IDs |
| --- | ---: | --- |
| util-linux | 36 | CVE-2026-76642, CVE-2026-78408, CVE-2026-78409, CVE-2026-78410 |
| libxml2 | 6 | CVE-2026-74860, CVE-2026-86138, CVE-2026-86140, CVE-2026-86142, CVE-2026-86143, CVE-2026-86144 |
| sqlite3 | 7 | CVE-2026-119373, CVE-2026-119374, CVE-2026-119379, CVE-2026-119586, CVE-2026-154739, CVE-2026-154740, CVE-2026-159452 |
| expat | 5 | CVE-2026-113351, CVE-2026-115506, CVE-2026-117610, CVE-2026-118370, CVE-2026-137992 |
| libx11 | 3 | CVE-2026-88806 |
| ncurses | 3 | CVE-2025-69720 |
| glibc | 2 | CVE-2026-146838 |
| libxi | 2 | CVE-2026-109089, CVE-2026-109090 |
| systemd libraries | 2 | CVE-2026-16742 |
| acl, dpkg, libsndfile, libxrender, libxtst, nss, perl, xdg-utils | 8 | CVE-2026-54369, CVE-2026-91094, CVE-2026-37555, CVE-2026-88807, CVE-2026-94286, CVE-2026-149235, CVE-2026-9538, CVE-2022-4055 |

Debian describes CVE-2026-74860 in Python bindings, which the backend does not install. The other libxml2 highs remain relevant to the installed native library. The image retains all package-level findings. This review identified no compatible package change with a verified reduction, so the repository change is this report. [Debian tracker for CVE-2026-74860](https://security-tracker.debian.org/tracker/CVE-2026-74860)

## Regression evidence

- All 23 backend tests passed on the Windows host. They cover Gemini's v1beta request and response contract with a mocked upstream, PDF input and output, user ownership, authentication, configuration errors and graceful shutdown. On Linux Node 24, the suite passed 22 tests and the missing-configuration subprocess hit its deadline. The original test passed on an isolated rerun with its 10-second deadline. A direct container invocation also exited with status 1 and named only the two missing variables. The review made no live Gemini API call.
- Frontend lint and the production build passed. Both npm audits returned zero vulnerabilities. All 12 security monitoring tests passed.
- The full development Compose smoke test passed on the rebuilt pair. It verified the SPA and proxy, liveness with MongoDB disconnected, readiness after MongoDB connected, registration, login, cookie authentication, logout and browser report generation and reload. Non-root Chromium produced readable PDFs with an extra renderer seccomp filter and a nested PID namespace. The original fixture hit MongoDB and browser deadlines during earlier runs. The passing run used longer deadlines in temporary test copies.
- The staging Compose regression passed Secure-cookie authentication, offline worker isolation and PDF transfer through the read-only Unix socket mount on the rebuilt image pair. The local trial reused the already-cached MongoDB image by its exact digest after a registry DNS failure. The staging manifests passed Kubernetes strict server-side dry run on local Minikube.
- The Kubernetes integration passed with the rebuilt pair in a disposable local namespace. It covered TLS, the SPA and API proxy, Secure login, MongoDB persistence, mocked Gemini, the existing PDF denial, rolling replacement, rollback and Pod self-healing. The first runtime attempt exceeded its rollout deadline. The passing test used a longer deadline in a temporary overlay. Deployment files in the repository retain their original configuration.

## Exposure and staging restrictions

Interview routes require authentication, resume uploads are validated as PDFs and parsed through `pdf-parse`, and the render input is HTML returned by Gemini. Users influence the model input, and Chromium can process inline data resources. The review found no application endpoint that explicitly sends input to the Debian XML parser. Reachability of the vulnerable parser through the renderer remains unverified.

- **Private staging** may proceed on an approved private host with a reviewed digest pair, authenticated and allowlisted ingress over HTTPS, no public listener, and the existing limits on HTML size, render time, memory, process count and concurrency. The production Compose worker runs non-root with Chromium's sandbox, no IP network, a read-only root filesystem, no MongoDB, JWT or Gemini credentials, and a restricted Unix socket. The renderer disables JavaScript and external resource loading. Use `compose.deploy.yaml` for staging with PDFs.
- **Kubernetes private staging** uses the existing ClusterIP/TLS deployment. Its configuration deliberately disables PDF rendering. Enabling PDFs there requires a separately verified sandboxed worker with equivalent isolation. The checked-in staging overlay pins an older digest pair. Staging a new release requires explicitly selecting its verified digests.
- **Public deployment** remains on hold. Require a supported fixed package or verified compatible replacement, fresh passing image and filesystem scans, and full release regressions on the intended deployment path. Keep weekly digest monitoring and track Debian's Trixie update. Rebuild and verify the published digests when a fix is available.
