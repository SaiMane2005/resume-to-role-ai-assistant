"""Export the two local release images and apply the Trivy policy to them."""

import gzip
from pathlib import Path
import shutil
import subprocess
import sys


TRIVY = "aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36"
APPS = ("backend", "frontend")


def scan_images(workspace):
    root = Path(__file__).resolve().parents[2]
    images = workspace / "release-images"
    reports = workspace / "trivy-reports"
    cache = workspace / "trivy-cache"
    for directory in (images, reports, cache):
        directory.mkdir(parents=True, exist_ok=True)

    for app in APPS:
        with subprocess.Popen(
            ("docker", "image", "save", f"resume-to-role-ci-{app}:latest"), stdout=subprocess.PIPE
        ) as archive, gzip.open(images / f"{app}.tar.gz", "wb", compresslevel=1) as compressed:
            shutil.copyfileobj(archive.stdout, compressed)
            if archive.wait() != 0:
                raise RuntimeError(f"Could not export the {app} image.")

    def trivy(*arguments):
        subprocess.run(
            (
                "docker", "run", "--rm",
                "--volume", f"{root}:/repo:ro",
                "--volume", f"{images}:/images:ro",
                "--volume", f"{reports}:/reports",
                "--volume", f"{cache}:/root/.cache/trivy",
                TRIVY, *arguments, "--timeout", "10m", "--no-progress", "--format", "json", "--exit-code", "0",
            ),
            check=True,
        )

    trivy("fs", "--scanners", "vuln,secret,misconfig", "--include-dev-deps", "--skip-dirs", "/repo/.git",
          "--output", "/reports/filesystem.json", "/repo")
    for app in APPS:
        trivy("image", "--scanners", "vuln,secret", "--image-config-scanners", "misconfig,secret",
              "--input", f"/images/{app}.tar.gz", "--output", f"/reports/{app}.json")

    return subprocess.run(
        (sys.executable, str(root / ".github/ci/trivy-policy.py"),
         *(str(reports / f"{target}.json") for target in ("filesystem", *APPS)))
    ).returncode


if __name__ == "__main__":
    sys.exit(scan_images(Path(sys.argv[1]).resolve()))
