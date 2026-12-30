"""Check the two CI-tagged images without loading local deployment credentials."""

import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from uuid import uuid4


ROOT = Path(__file__).resolve().parents[2]
IMAGES = {
    "backend": "resume-to-role-ci-backend:latest",
    "frontend": "resume-to-role-ci-frontend:latest",
}
SECRET_NAMES = {"MONGO_URI", "JWT_SECRET", "GOOGLE_GENAI_API_KEY"}


def run(*args, **kwargs):
    return subprocess.run(args, cwd=ROOT, check=True, **kwargs)


def verify_image_config():
    configs = run("docker", "image", "inspect", *IMAGES.values(), capture_output=True, text=True)
    for service, image in zip(IMAGES, json.loads(configs.stdout), strict=True):
        config = image["Config"]
        names = {entry.split("=", 1)[0] for entry in config.get("Env", [])}
        user = (config.get("User") or "").split(":", 1)[0]
        if names & SECRET_NAMES or user in {"", "0", "root"}:
            raise RuntimeError(f"Unsafe runtime configuration in the {service} image.")

    app_locations = {"backend": "/app", "frontend": "/usr/share/nginx/html"}
    for service, location in app_locations.items():
        matches = run(
            "docker", "run", "--rm", "--pull", "never", "--network", "none",
            "--entrypoint", "find", IMAGES[service], location,
            "-path", f"{location}/node_modules", "-prune", "-o", "-name", ".env*", "-print",
            capture_output=True, text=True,
        )
        if matches.stdout.strip():
            raise RuntimeError(f"An environment file was copied into the {service} image.")


def smoke(directory):
    env_file = directory / "backend.env"
    env_file.write_text(
        "MONGO_URI=mongodb://mongo:27017/resume_to_role_ci\n"
        "JWT_SECRET=ci-fixture-signing-value\n"
        "GOOGLE_GENAI_API_KEY=\n"
        "CORS_ALLOWED_ORIGINS=\n"
        "TRUST_PROXY=\n",
        encoding="utf-8",
    )
    env = dict(os.environ, BACKEND_ENV_FILE=str(env_file), BACKEND_NODE_ENV="development", BACKEND_PORT="3000")
    prefix = (
        "docker", "compose", "--project-name", f"resume-ci-{uuid4().hex[:12]}",
        "--env-file", str(env_file), "-f", "compose.yaml", "-f", ".github/ci/compose.test.yaml",
    )

    def compose(*args, **kwargs):
        return run(*prefix, *args, env=env, **kwargs)

    probe = (ROOT / ".github/ci/compose-probe.mjs").read_text(encoding="utf-8")
    up = ("up", "-d", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "90")
    compose("config", "--quiet")
    compose("pull", "mongo")
    try:
        compose(*up, "backend", "frontend")
        compose("exec", "-T", "backend", "node", "--input-type=module", "-", "offline", input=probe, text=True)
        compose(*up, "mongo")
        compose("exec", "-T", "backend", "node", "--input-type=module", "-", "online", input=probe, text=True)
        compose("ps")
        chromium_probe = (ROOT / ".github/ci/chromium-probe.cjs").read_text(encoding="utf-8")
        compose("exec", "-T", "backend", "node", "-", input=chromium_probe, text=True)

        dist = directory / "dist"
        dist.mkdir()
        compose("cp", "frontend:/usr/share/nginx/html/.", str(dist))
        fixture = ROOT / "Backend/src/interview.browser.test.cjs"
        compose(
            "run", "--rm", "--no-deps", "-T",
            "--volume", f"{fixture}:/app/src/interview.browser.test.cjs:ro",
            "--volume", f"{dist}:/Frontend/dist:ro",
            "backend", "node", "--test", "src/interview.browser.test.cjs",
        )
    except subprocess.CalledProcessError:
        subprocess.run((*prefix, "logs", "--no-color", "--tail", "50"), cwd=ROOT, env=env, check=False)
        raise
    finally:
        compose("down", "--timeout", "20")


if __name__ == "__main__":
    verify_image_config()
    with TemporaryDirectory(prefix="resume-ci-") as directory:
        smoke(Path(directory))
