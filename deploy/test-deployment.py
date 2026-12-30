"""Validate staging Compose and exercise isolated renderer and proxy paths."""

import argparse
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]


def verify(directory, config_only):
    directory = Path(directory)
    secrets = directory / "backend.env"
    secrets.write_text(
        "MONGO_URI=mongodb://mongo:27017/deployment_test\n"
        "JWT_SECRET=deployment-fixture\nGOOGLE_GENAI_API_KEY=offline-fixture\n",
        encoding="utf-8",
    )
    release = directory / "release.env"
    release.write_text(f"BACKEND_DIGEST=sha256:{'a' * 64}\nFRONTEND_DIGEST=sha256:{'b' * 64}\n",
                       encoding="utf-8")
    env = dict(os.environ, BACKEND_ENV_FILE=str(secrets))
    for key in ("BACKEND_DIGEST", "FRONTEND_DIGEST"):
        env.pop(key, None)

    def docker(*args, **options):
        return subprocess.run(("docker", *args), cwd=ROOT, env=env, check=True, **options)

    prefix = ("compose", "-p", f"resume-deploy-test-{uuid4().hex[:10]}",
              "--env-file", str(release), "-f", "compose.deploy.yaml")
    services = json.loads(docker(*prefix, "config", "--format", "json", capture_output=True, text=True).stdout)["services"]
    assert all("@sha256:" in service["image"] and "build" not in service for service in services.values())
    assert services["frontend"]["ports"][0]["host_ip"] == "127.0.0.1"
    renderer = services["renderer"]
    assert renderer["network_mode"] == "none" and renderer["read_only"]
    assert not renderer.get("privileged") and not renderer.get("environment", {}).keys() & {
        "MONGO_URI", "JWT_SECRET", "GOOGLE_GENAI_API_KEY"
    }
    assert "no-new-privileges:true" in renderer["security_opt"]
    assert any(option.startswith("seccomp=") for option in renderer["security_opt"])
    assert services["backend"]["volumes"][0]["read_only"]
    print("Digest-only images, loopback bind, renderer isolation and socket permissions configured.", flush=True)
    if config_only:
        return

    def compose(*args, **options):
        return docker(*prefix, "-f", "deploy/compose.test.yaml", *args, **options)

    compose("pull", "mongo")
    try:
        compose("up", "-d", "--wait", "--wait-timeout", "100", "--no-build", "--pull", "never")
        probe = (ROOT / ".github/ci/compose-probe.mjs").read_text(encoding="utf-8")
        compose("exec", "-T", "backend", "node", "--input-type=module", "-", "online", "secure",
                input=probe, text=True)
        worker = compose("ps", "-q", "renderer", capture_output=True, text=True).stdout.strip()
        assert docker("inspect", "--format", "{{.HostConfig.NetworkMode}}", worker, capture_output=True,
                      text=True).stdout.strip() == "none"
        script = (ROOT / ".github/ci/chromium-probe.cjs").read_text(encoding="utf-8")
        compose("exec", "-T", "renderer", "node", "-", input=script, text=True)
        compose("exec", "-T", "backend", "node", "-e", """
const assert = require("node:assert/strict");
const { requestPdf, socketPath } = require("./src/services/pdf-renderer");
requestPdf(socketPath, "<h1>Deployment socket fixture</h1>").then(pdf => {
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
    console.log("Backend received a PDF through the read-only Unix socket mount.");
}).catch(error => { console.error(error.message); process.exitCode = 1; });
""")
    finally:
        compose("down", "--volumes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--config-only", action="store_true")
    with TemporaryDirectory(prefix="resume-deploy-test-") as directory:
        verify(directory, parser.parse_args().config_only)
