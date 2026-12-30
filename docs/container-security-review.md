# Container security review

Reviewed on 2026-12-29 on Linux AMD64. PR #4 used Debian 12 Bookworm with full Chromium. The candidate uses Debian 13 Trixie and Debian's Chromium Headless Shell.

## Before and after

The local Bookworm and Trixie scans used the same pinned Trivy 0.77.0 scanner and vulnerability database. Counts are per package and advisory, so an advisory can appear against several binary packages. The local Bookworm scan reproduced the PR's critical and high counts and reported two additional unknown findings.

| Scan | Critical | High | Medium | Low | Unknown | Blocking |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Backend, PR #4 | 4 | 119 | 291 | 258 | 63 | 0 |
| Backend, local Bookworm baseline | 4 | 119 | 291 | 258 | 65 | 0 |
| Backend, rebuilt Trixie | 1 | 73 | 142 | 129 | 38 | 0 |
| Frontend, local baseline | 0 | 0 | 1 | 0 | 0 | 0 |
| Frontend, rebuilt | 0 | 0 | 1 | 0 | 0 | 0 |
| Filesystem, local baseline | 0 | 0 | 0 | 0 | 0 | 0 |
| Filesystem, current | 0 | 0 | 0 | 0 | 0 | 0 |

The backend went from 60 distinct critical or high advisory IDs to 36. Of the original IDs, 34 dropped out of those severity levels and 26 remain. Trixie introduced 10 newly reported IDs at those levels, which are included in the inventory.

## Package updates and removals

- Debian 13 is the current supported stable release. Full Debian support runs through August 2028. Debian 12 is in LTS. Node stays on major version 24, with the backend build and runtime using the same Debian release. [Debian 13 release information](https://www.debian.org/releases/trixie/) · [Debian 12 release information](https://www.debian.org/releases/bookworm/)
- The package inventory fell from **266 to 184** installed Debian packages. Headless Shell avoids the desktop GTK stack, systemd, the D-Bus user session, and Chromium's setuid sandbox helper. The existing non-root user, no-new-privileges setting, and Chromium seccomp profile still apply. A renderer probe verified an additional seccomp filter and a nested PID namespace, and Chromium produced a PDF with readable text.
- Debian's signed repositories supplied Chromium 156.0.8078.159-1~deb13u1 and the Trixie library updates. A simulated upgrade on the rebuilt backend showed no pending package updates. The frontend rebuild used nginx 1.30.9-r0 and current signed Alpine packages. Alpine's simulated upgrade offered no additional updates.

| Original critical advisory | Package | Trixie result |
| --- | --- | --- |
| [CVE-2026-58016](https://security-tracker.debian.org/tracker/CVE-2026-58016) | GLib | Fixed by the installed libglib2.0-0t64 2.84.4-3~deb13u5. |
| [CVE-2025-7458](https://security-tracker.debian.org/tracker/CVE-2025-7458) | SQLite | Fixed by the installed libsqlite3-0 3.46.1-7+deb13u2. |
| [CVE-2023-45853](https://security-tracker.debian.org/tracker/CVE-2023-45853) | zlib | Fixed by the installed zlib1g 1:1.3.dfsg+really1.3.1-1+deb13u1. |
| [CVE-2026-6653](https://security-tracker.debian.org/tracker/CVE-2026-6653) | libxml2 | Still flagged at 2.12.7+dfsg+really2.9.14-2.1+deb13u3, the current Trixie candidate. Debian lists a fix in its testing and unstable releases. |

## Remaining risk and deployment decision

- The libxml2 dependency remains through the signed Mesa and LLVM graphics packages. Debian records the libxml2 advisory as a minor issue without a Trixie security advisory. The report retains Trivy's critical severity. Track Trixie updates and rebuild when a fixed package is published for this release. [Debian tracker for CVE-2026-6653](https://security-tracker.debian.org/tracker/CVE-2026-6653)
- The remaining 73 high findings include repeated entries against binary packages from the util-linux source package, plus findings in libxml2, SQLite, Expat and other dependencies. Debian marks core packages such as bsdutils and util-linux essential, and login and mount as required. This review keeps the supported base package set intact.
- The existing CI policy blocks high and critical vulnerabilities when Trivy identifies a fixed version. It also blocks high and critical secrets and misconfigurations. Trivy reported no fixed version for the remaining backend critical or high findings, so the gate reports them as open. The scan and policy apply no new exclusions.
- The frontend's medium finding is DS-0013, which flags directory changes in inherited image build history. It is a configuration finding. The application image runs Nginx under UID 101.
- **Recommendation. Keep the application in private staging.** Before public exposure, resolve the outstanding critical findings or approve a documented, time-bounded risk exception. Keep Chromium sandboxing and non-root execution, restrict renderer egress from internal and metadata services, and validate HTTPS, authentication, and resource limits on the intended deployment host.

## Validation

Both images built locally. The 21 Node 24 backend tests, frontend lint and production build, both npm audits, and the browser regression passed. The isolated Compose run verified liveness, MongoDB readiness, Nginx routing and static assets, registration, login, cookie authentication and logout. It also verified Chromium renderer isolation and readable PDF output. Test data was confined to disposable MongoDB.

## Critical and high advisory inventory

This inventory identifies every high and critical advisory in the paired scans and the installed packages attached to it. A dash means there was no high or critical entry for that advisory in that scan. Links point to the Debian tracker. The frontend and filesystem had no high or critical findings.

| Advisory | Bookworm packages and severity | Trixie packages and severity |
| --- | --- | --- |
| [CVE-2023-45853](https://security-tracker.debian.org/tracker/CVE-2023-45853) | zlib1g 1:1.2.13.dfsg-1+deb12u1 (critical) | — |
| [CVE-2025-7458](https://security-tracker.debian.org/tracker/CVE-2025-7458) | libsqlite3-0 3.40.1-2+deb12u2 (critical) | — |
| [CVE-2026-58016](https://security-tracker.debian.org/tracker/CVE-2026-58016) | libglib2.0-0 2.74.6-2+deb12u9 (critical) | — |
| [CVE-2026-6653](https://security-tracker.debian.org/tracker/CVE-2026-6653) | libxml2 2.9.14+dfsg-1.3~deb12u6 (critical) | libxml2 2.12.7+dfsg+really2.9.14-2.1+deb13u3 (critical) |
| [CVE-2022-4055](https://security-tracker.debian.org/tracker/CVE-2022-4055) | xdg-utils 1.1.3-4.1 (high) | xdg-utils 1.2.1-2 (high) |
| [CVE-2023-25193](https://security-tracker.debian.org/tracker/CVE-2023-25193) | libharfbuzz-subset0 6.0.0+dfsg-3 (high) · libharfbuzz0b 6.0.0+dfsg-3 (high) | — |
| [CVE-2023-52355](https://security-tracker.debian.org/tracker/CVE-2023-52355) | libtiff6 4.5.0-6+deb12u5 (high) | — |
| [CVE-2025-69720](https://security-tracker.debian.org/tracker/CVE-2025-69720) | libncursesw6 6.4-4 (high) · libtinfo6 6.4-4 (high) · ncurses-base 6.4-4 (high) · ncurses-bin 6.4-4 (high) | libtinfo6 6.5+20250216-2 (high) · ncurses-base 6.5+20250216-2 (high) · ncurses-bin 6.5+20250216-2 (high) |
| [CVE-2026-107364](https://security-tracker.debian.org/tracker/CVE-2026-107364) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-109089](https://security-tracker.debian.org/tracker/CVE-2026-109089) | libxi6 2:1.8-1+b1 (high) | libxi6 2:1.8.2-1 (high) |
| [CVE-2026-109090](https://security-tracker.debian.org/tracker/CVE-2026-109090) | libxi6 2:1.8-1+b1 (high) | libxi6 2:1.8.2-1 (high) |
| [CVE-2026-109908](https://security-tracker.debian.org/tracker/CVE-2026-109908) | libfontenc1 1:1.1.4-1 (high) | — |
| [CVE-2026-112315](https://security-tracker.debian.org/tracker/CVE-2026-112315) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-112316](https://security-tracker.debian.org/tracker/CVE-2026-112316) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-112317](https://security-tracker.debian.org/tracker/CVE-2026-112317) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-112318](https://security-tracker.debian.org/tracker/CVE-2026-112318) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-112319](https://security-tracker.debian.org/tracker/CVE-2026-112319) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-112320](https://security-tracker.debian.org/tracker/CVE-2026-112320) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-112321](https://security-tracker.debian.org/tracker/CVE-2026-112321) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-112322](https://security-tracker.debian.org/tracker/CVE-2026-112322) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-112323](https://security-tracker.debian.org/tracker/CVE-2026-112323) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-113351](https://security-tracker.debian.org/tracker/CVE-2026-113351) | — | libexpat1 2.9.0-1~deb13u1 (high) |
| [CVE-2026-115506](https://security-tracker.debian.org/tracker/CVE-2026-115506) | — | libexpat1 2.9.0-1~deb13u1 (high) |
| [CVE-2026-117610](https://security-tracker.debian.org/tracker/CVE-2026-117610) | — | libexpat1 2.9.0-1~deb13u1 (high) |
| [CVE-2026-11822](https://security-tracker.debian.org/tracker/CVE-2026-11822) | libsqlite3-0 3.40.1-2+deb12u2 (high) | — |
| [CVE-2026-11824](https://security-tracker.debian.org/tracker/CVE-2026-11824) | libsqlite3-0 3.40.1-2+deb12u2 (high) | — |
| [CVE-2026-118370](https://security-tracker.debian.org/tracker/CVE-2026-118370) | — | libexpat1 2.9.0-1~deb13u1 (high) |
| [CVE-2026-118380](https://security-tracker.debian.org/tracker/CVE-2026-118380) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-119079](https://security-tracker.debian.org/tracker/CVE-2026-119079) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-119373](https://security-tracker.debian.org/tracker/CVE-2026-119373) | libsqlite3-0 3.40.1-2+deb12u2 (high) | libsqlite3-0 3.46.1-7+deb13u2 (high) |
| [CVE-2026-119374](https://security-tracker.debian.org/tracker/CVE-2026-119374) | — | libsqlite3-0 3.46.1-7+deb13u2 (high) |
| [CVE-2026-119379](https://security-tracker.debian.org/tracker/CVE-2026-119379) | libsqlite3-0 3.40.1-2+deb12u2 (high) | libsqlite3-0 3.46.1-7+deb13u2 (high) |
| [CVE-2026-119586](https://security-tracker.debian.org/tracker/CVE-2026-119586) | libsqlite3-0 3.40.1-2+deb12u2 (high) | libsqlite3-0 3.46.1-7+deb13u2 (high) |
| [CVE-2026-137717](https://security-tracker.debian.org/tracker/CVE-2026-137717) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-137992](https://security-tracker.debian.org/tracker/CVE-2026-137992) | — | libexpat1 2.9.0-1~deb13u1 (high) |
| [CVE-2026-144713](https://security-tracker.debian.org/tracker/CVE-2026-144713) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-144715](https://security-tracker.debian.org/tracker/CVE-2026-144715) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-146838](https://security-tracker.debian.org/tracker/CVE-2026-146838) | libc-bin 2.36-9+deb12u15 (high) · libc6 2.36-9+deb12u15 (high) | libc-bin 2.41-12+deb13u6 (high) · libc6 2.41-12+deb13u6 (high) |
| [CVE-2026-149235](https://security-tracker.debian.org/tracker/CVE-2026-149235) | libnss3 2:3.87.1-1+deb12u4 (high) | libnss3 2:3.110-1+deb13u5 (high) |
| [CVE-2026-154197](https://security-tracker.debian.org/tracker/CVE-2026-154197) | libcryptsetup12 2:2.6.1-4~deb12u2 (high) | — |
| [CVE-2026-154739](https://security-tracker.debian.org/tracker/CVE-2026-154739) | libsqlite3-0 3.40.1-2+deb12u2 (high) | libsqlite3-0 3.46.1-7+deb13u2 (high) |
| [CVE-2026-154740](https://security-tracker.debian.org/tracker/CVE-2026-154740) | libsqlite3-0 3.40.1-2+deb12u2 (high) | libsqlite3-0 3.46.1-7+deb13u2 (high) |
| [CVE-2026-16742](https://security-tracker.debian.org/tracker/CVE-2026-16742) | libpam-systemd 252.39-1~deb12u2 (high) · libsystemd-shared 252.39-1~deb12u2 (high) · libsystemd0 252.39-1~deb12u2 (high) · libudev1 252.39-1~deb12u2 (high) · systemd 252.39-1~deb12u2 (high) · systemd-sysv 252.39-1~deb12u2 (high) | libsystemd0 257.13-1~deb13u1 (high) · libudev1 257.13-1~deb13u1 (high) |
| [CVE-2026-34990](https://security-tracker.debian.org/tracker/CVE-2026-34990) | libcups2 2.4.2-3+deb12u11 (high) | — |
| [CVE-2026-37555](https://security-tracker.debian.org/tracker/CVE-2026-37555) | libsndfile1 1.2.0-1+deb12u1 (high) | libsndfile1 1.2.2-2+deb13u1 (high) |
| [CVE-2026-41992](https://security-tracker.debian.org/tracker/CVE-2026-41992) | gzip 1.12-1 (high) | — |
| [CVE-2026-54369](https://security-tracker.debian.org/tracker/CVE-2026-54369) | libacl1 2.3.1-3 (high) | libacl1 2.3.2-2+b1 (high) |
| [CVE-2026-58010](https://security-tracker.debian.org/tracker/CVE-2026-58010) | libglib2.0-0 2.74.6-2+deb12u9 (high) | — |
| [CVE-2026-58011](https://security-tracker.debian.org/tracker/CVE-2026-58011) | libglib2.0-0 2.74.6-2+deb12u9 (high) | — |
| [CVE-2026-58012](https://security-tracker.debian.org/tracker/CVE-2026-58012) | libglib2.0-0 2.74.6-2+deb12u9 (high) | — |
| [CVE-2026-58013](https://security-tracker.debian.org/tracker/CVE-2026-58013) | libglib2.0-0 2.74.6-2+deb12u9 (high) | — |
| [CVE-2026-58014](https://security-tracker.debian.org/tracker/CVE-2026-58014) | libglib2.0-0 2.74.6-2+deb12u9 (high) | — |
| [CVE-2026-58015](https://security-tracker.debian.org/tracker/CVE-2026-58015) | libglib2.0-0 2.74.6-2+deb12u9 (high) | — |
| [CVE-2026-71199](https://security-tracker.debian.org/tracker/CVE-2026-71199) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-71200](https://security-tracker.debian.org/tracker/CVE-2026-71200) | libgssapi-krb5-2 1.20.1-2+deb12u5 (high) · libk5crypto3 1.20.1-2+deb12u5 (high) · libkrb5-3 1.20.1-2+deb12u5 (high) · libkrb5support0 1.20.1-2+deb12u5 (high) | — |
| [CVE-2026-74860](https://security-tracker.debian.org/tracker/CVE-2026-74860) | libxml2 2.9.14+dfsg-1.3~deb12u6 (high) | libxml2 2.12.7+dfsg+really2.9.14-2.1+deb13u3 (high) |
| [CVE-2026-76642](https://security-tracker.debian.org/tracker/CVE-2026-76642) | — | bsdutils 1:2.41.5-0+deb13u1 (high) · libblkid1 2.41.5-0+deb13u1 (high) · liblastlog2-2 2.41.5-0+deb13u1 (high) · libmount1 2.41.5-0+deb13u1 (high) · libsmartcols1 2.41.5-0+deb13u1 (high) · libuuid1 2.41.5-0+deb13u1 (high) · login 1:4.16.0-2+really2.41.5-0+deb13u1 (high) · mount 2.41.5-0+deb13u1 (high) · util-linux 2.41.5-0+deb13u1 (high) |
| [CVE-2026-78408](https://security-tracker.debian.org/tracker/CVE-2026-78408) | — | bsdutils 1:2.41.5-0+deb13u1 (high) · libblkid1 2.41.5-0+deb13u1 (high) · liblastlog2-2 2.41.5-0+deb13u1 (high) · libmount1 2.41.5-0+deb13u1 (high) · libsmartcols1 2.41.5-0+deb13u1 (high) · libuuid1 2.41.5-0+deb13u1 (high) · login 1:4.16.0-2+really2.41.5-0+deb13u1 (high) · mount 2.41.5-0+deb13u1 (high) · util-linux 2.41.5-0+deb13u1 (high) |
| [CVE-2026-78409](https://security-tracker.debian.org/tracker/CVE-2026-78409) | — | bsdutils 1:2.41.5-0+deb13u1 (high) · libblkid1 2.41.5-0+deb13u1 (high) · liblastlog2-2 2.41.5-0+deb13u1 (high) · libmount1 2.41.5-0+deb13u1 (high) · libsmartcols1 2.41.5-0+deb13u1 (high) · libuuid1 2.41.5-0+deb13u1 (high) · login 1:4.16.0-2+really2.41.5-0+deb13u1 (high) · mount 2.41.5-0+deb13u1 (high) · util-linux 2.41.5-0+deb13u1 (high) |
| [CVE-2026-78410](https://security-tracker.debian.org/tracker/CVE-2026-78410) | — | bsdutils 1:2.41.5-0+deb13u1 (high) · libblkid1 2.41.5-0+deb13u1 (high) · liblastlog2-2 2.41.5-0+deb13u1 (high) · libmount1 2.41.5-0+deb13u1 (high) · libsmartcols1 2.41.5-0+deb13u1 (high) · libuuid1 2.41.5-0+deb13u1 (high) · login 1:4.16.0-2+really2.41.5-0+deb13u1 (high) · mount 2.41.5-0+deb13u1 (high) · util-linux 2.41.5-0+deb13u1 (high) |
| [CVE-2026-86138](https://security-tracker.debian.org/tracker/CVE-2026-86138) | libxml2 2.9.14+dfsg-1.3~deb12u6 (high) | libxml2 2.12.7+dfsg+really2.9.14-2.1+deb13u3 (high) |
| [CVE-2026-86140](https://security-tracker.debian.org/tracker/CVE-2026-86140) | libxml2 2.9.14+dfsg-1.3~deb12u6 (high) | libxml2 2.12.7+dfsg+really2.9.14-2.1+deb13u3 (high) |
| [CVE-2026-86142](https://security-tracker.debian.org/tracker/CVE-2026-86142) | libxml2 2.9.14+dfsg-1.3~deb12u6 (high) | libxml2 2.12.7+dfsg+really2.9.14-2.1+deb13u3 (high) |
| [CVE-2026-86143](https://security-tracker.debian.org/tracker/CVE-2026-86143) | libxml2 2.9.14+dfsg-1.3~deb12u6 (high) | libxml2 2.12.7+dfsg+really2.9.14-2.1+deb13u3 (high) |
| [CVE-2026-86144](https://security-tracker.debian.org/tracker/CVE-2026-86144) | libxml2 2.9.14+dfsg-1.3~deb12u6 (high) | libxml2 2.12.7+dfsg+really2.9.14-2.1+deb13u3 (high) |
| [CVE-2026-88806](https://security-tracker.debian.org/tracker/CVE-2026-88806) | libx11-6 2:1.8.4-2+deb12u2 (high) · libx11-data 2:1.8.4-2+deb12u2 (high) · libx11-xcb1 2:1.8.4-2+deb12u2 (high) | libx11-6 2:1.8.12-1 (high) · libx11-data 2:1.8.12-1 (high) · libx11-xcb1 2:1.8.12-1 (high) |
| [CVE-2026-88807](https://security-tracker.debian.org/tracker/CVE-2026-88807) | libxrender1 1:0.9.10-1.1 (high) | libxrender1 1:0.9.12-1 (high) |
| [CVE-2026-91094](https://security-tracker.debian.org/tracker/CVE-2026-91094) | dpkg 1.21.23 (high) | dpkg 1.22.22 (high) |
| [CVE-2026-94286](https://security-tracker.debian.org/tracker/CVE-2026-94286) | libxtst6 2:1.2.3-1.1 (high) | libxtst6 2:1.2.5-1 (high) |
| [CVE-2026-9538](https://security-tracker.debian.org/tracker/CVE-2026-9538) | perl-base 5.36.0-7+deb12u4 (high) | perl-base 5.40.1-6+deb13u1 (high) |
