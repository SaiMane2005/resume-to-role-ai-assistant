"""Exercise the private Kubernetes stack with synthetic data on an explicit test context."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import secrets
import shutil
import ssl
import subprocess
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import HTTPSHandler, ProxyHandler, Request, build_opener


ROOT = Path(__file__).resolve().parent
OVERLAY = ROOT / "overlays/test"
NAMESPACE = "resume-to-role-test"


def kubectl(context, *args, **kwargs):
    return subprocess.run(["kubectl", "--context", context, *args], check=True, text=True, **kwargs)


def check_context(context):
    current = subprocess.check_output(["kubectl", "config", "current-context"], text=True).strip()
    if context not in {"minikube", "kind-resume-k8s-ci"} or current != context:
        raise SystemExit("Choose the active minikube or kind-resume-k8s-ci test context.")


def tls_certificate(directory, openssl_image):
    cert, key = directory / "localhost.crt", directory / "localhost.key"
    request = [
        "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "7",
        "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
    ]
    if openssl_image:
        command = [
            "docker", "run", "--rm", "--pull=never", "--network=none", "--read-only",
            "--mount", f"type=bind,source={directory},target=/tls", "--entrypoint", "openssl", openssl_image,
            *request, "-keyout", f"/tls/{key.name}", "-out", f"/tls/{cert.name}",
        ]
        subprocess.run(command, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return cert, key

    openssl = shutil.which("openssl")
    if not openssl and os.name == "nt":
        git = shutil.which("git")
        if git:
            openssl = Path(git).resolve().parents[1] / "usr/bin/openssl.exe"
    if not openssl:
        raise SystemExit("OpenSSL is required. On Windows, Git for Windows includes it.")
    subprocess.run([openssl, *request, "-keyout", key, "-out", cert],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return cert, key


def until(check, seconds=90):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if result := check():
            return result
        time.sleep(1)
    raise RuntimeError("Timed out waiting for the Kubernetes check.")


@contextmanager
def frontend_tunnel(context, cert):
    with tempfile.TemporaryFile(mode="w+b") as output:
        proxy = subprocess.Popen([
            "kubectl", "--context", context, "-n", NAMESPACE, "port-forward",
            "--address", "127.0.0.1", "svc/frontend", ":8443",
        ], stdout=output, stderr=subprocess.STDOUT)
        try:
            def forwarded_port():
                output.seek(0)
                for line in output.read().decode().splitlines():
                    if line.startswith("Forwarding from 127.0.0.1:"):
                        return line.split()[2].rsplit(":", 1)[1]
                if proxy.poll() is not None:
                    raise RuntimeError("Frontend port-forward exited before binding.")
                return None

            origin = "https://127.0.0.1:" + until(forwarded_port, seconds=20)
            opener = build_opener(ProxyHandler({}), HTTPSHandler(context=ssl.create_default_context(cafile=str(cert))))

            def request(path, *, status=200, data=None, cookie=None):
                headers = {"Content-Type": "application/json"}
                if cookie:
                    headers["Cookie"] = cookie
                req = Request(origin + path, data=json.dumps(data).encode() if data is not None else None,
                              headers=headers)
                try:
                    response = opener.open(req, timeout=6)
                except HTTPError as error:
                    response = error
                with response:
                    assert response.status == status, f"{path} returned {response.status}, expected {status}"
                    body = response.read()
                    if response.headers.get_content_type() == "application/json":
                        body = json.loads(body)
                    return body, response.headers

            yield request
        finally:
            proxy.terminate()
            proxy.wait(timeout=10)


def smoke(request):
    html, _ = request("/")
    assert b'id="root"' in html
    assert request("/interview/k8s-probe")[0] == html
    assert request("/health")[0] == {"status": "ok"}
    assert request("/ready")[0] == {"status": "ready"}
    assert request("/api/auth/get-me", status=401)[0]["code"] == "SIGN_IN_REQUIRED"
    identity = {
        "username": "k8s-probe",
        "email": "k8s-probe@example.test",
        "password": secrets.token_urlsafe(24),
    }
    request("/api/auth/register", status=201, data=identity)
    _, headers = request("/api/auth/login", data=identity)
    session = headers.get("Set-Cookie", "")
    assert all(flag in session for flag in ("; Secure", "; HttpOnly", "; SameSite=Lax"))
    cookie = session.split(";", 1)[0]
    report, _ = request("/api/interview/", status=201, cookie=cookie, data={
        "jobDescription": "Synthetic developer role",
        "selfDescription": "Synthetic candidate",
    })
    report_id = report["interviewReport"]["_id"]
    fetched, _ = request(f"/api/interview/report/{report_id}", cookie=cookie)
    assert fetched["interviewReport"]["title"] == "Synthetic Kubernetes interview"
    blocked, _ = request(f"/api/interview/resume/pdf/{report_id}", status=503, data={}, cookie=cookie)
    assert blocked["code"] == "PDF_RENDERING_DISABLED"
    print("Verified TLS, SPA, proxied health, Secure login, MongoDB persistence, mocked Gemini and PDF denial.", flush=True)
    return identity["email"], cookie


def exercise_rollout(run, request, email, cookie):
    def document(*args):
        return json.loads(run(*args, "-o", "json", capture_output=True).stdout)

    def ready_backend(excluding=None):
        pods = document("get", "pods", "-l", "app=backend")["items"]
        for pod in pods:
            metadata = pod["metadata"]
            conditions = pod.get("status", {}).get("conditions", [])
            if metadata.get("deletionTimestamp") or metadata["uid"] == excluding:
                continue
            if any(item["type"] == "Ready" and item["status"] == "True" for item in conditions):
                return metadata
        return None

    original = until(ready_backend)
    run("rollout", "restart", "deployment/backend")
    until(lambda: (request("/ready"), ready_backend(original["uid"]))[1])
    run("rollout", "status", "deployment/backend", "--timeout=120s")
    healthy = until(lambda: ready_backend(original["uid"]))
    revision = document("get", "deployment/backend")["metadata"]["annotations"]["deployment.kubernetes.io/revision"]
    print("Rolling replacement passed: a new backend Pod became Ready through the same Service.", flush=True)

    # A bad readiness probe leaves the previous revision serving while the new Pod stays out of the Service.
    readiness_patch = {"spec": {"template": {"spec": {"containers": [
        {"name": "backend", "readinessProbe": {"httpGet": {"path": "/missing-kubernetes-probe"}}},
    ]}}}}
    run("patch", "deployment/backend", "--type=strategic", "-p", json.dumps(readiness_patch, separators=(",", ":")))
    def failed_revision_running():
        pods = document("get", "pods", "-l", "app=backend")["items"]
        return any(
            pod["metadata"]["uid"] != healthy["uid"]
            and not pod["metadata"].get("deletionTimestamp")
            and any(
                status.get("state", {}).get("running") and status.get("started") and not status.get("ready")
                for status in pod.get("status", {}).get("containerStatuses", [])
            )
            for pod in pods
        )

    until(failed_revision_running)
    assert request("/api/auth/get-me", cookie=cookie)[0]["user"]["email"] == email
    run("rollout", "undo", "deployment/backend", f"--to-revision={revision}")
    run("rollout", "status", "deployment/backend", "--timeout=120s")
    restored = document("get", "deployment/backend")["spec"]["template"]["spec"]["containers"][0]
    assert restored["readinessProbe"]["httpGet"]["path"] == "/ready"
    assert request("/api/auth/get-me", cookie=cookie)[0]["user"]["email"] == email
    print("Rollback passed: bad readiness kept the new revision out and undo restored the previous template.", flush=True)

    active = until(ready_backend)
    run("delete", "pod", active["name"], "--wait=false")
    replacement = until(lambda: ready_backend(active["uid"]))
    run("rollout", "status", "deployment/backend", "--timeout=120s")
    assert request("/api/auth/get-me", cookie=cookie)[0]["user"]["email"] == email
    _, headers = request("/api/auth/logout", data={}, cookie=cookie)
    assert headers.get("Set-Cookie", "").startswith("token=;")
    request("/api/auth/get-me", status=401, cookie=cookie)
    print(f"Self-healing passed: {active['name']} was replaced by {replacement['name']}. Logout revoked the session.",
          flush=True)


def execute(args, directory):
    check_context(args.context)
    cert, key = tls_certificate(directory, args.openssl_image)

    def run(*command, **kwargs):
        return kubectl(args.context, "-n", NAMESPACE, *command, **kwargs)

    # Atomic creation prevents this test from overwriting any existing namespace or its Secrets.
    kubectl(args.context, "create", "--save-config", "-f", OVERLAY / "namespace.yaml")
    passed = False
    try:
        run("apply", "--dry-run=server", "--validate=strict", "-k", OVERLAY)
        run("create", "secret", "tls", "frontend-tls", f"--cert={cert}", f"--key={key}")
        fixture = {
            "apiVersion": "v1",
            "kind": "Secret",
            "metadata": {"name": "backend-secrets"},
            "stringData": {
                "MONGO_URI": "mongodb://mongo:27017/kubernetes_fixture",
                "JWT_SECRET": secrets.token_urlsafe(48),
                "GOOGLE_GENAI_API_KEY": "kubernetes-mock-fixture",
            },
        }
        run("create", "-f", "-", input=json.dumps(fixture))
        run("apply", "-k", OVERLAY)
        for app in ("mongo", "backend", "frontend"):
            run("rollout", "status", f"deployment/{app}", "--timeout=180s")
        run("exec", "deployment/backend", "--", "node", "-e", """
const assert = require("node:assert/strict")
const { existsSync } = require("node:fs")
for (const name of ["PDF_RENDER_SOCKET", "PUPPETEER_EXECUTABLE_PATH"]) {
    assert.ok(process.env[name] && !existsSync(process.env[name]))
}
""")
        with frontend_tunnel(args.context, cert) as request:
            email, cookie = smoke(request)
            exercise_rollout(run, request, email, cookie)
        run("get", "pods,services", "-o", "wide")
        passed = True
    finally:
        if not passed:
            run("get", "pods,deployments,services", "-o", "wide")
        if args.keep:
            if passed:
                print(f"Test resources retained in {NAMESPACE}. TLS certificate: {cert}", flush=True)
        else:
            run("delete", "namespace", NAMESPACE, "--wait=false")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--context", required=True)
    parser.add_argument("--openssl-image", help="Generate the test TLS pair with OpenSSL in a cached Docker image.")
    parser.add_argument("--keep", type=Path, metavar="NEW_TLS_DIRECTORY",
                        help="Retain the test namespace and save its TLS files in a new private directory.")
    args = parser.parse_args()
    if args.keep:
        args.keep.mkdir()
        execute(args, args.keep.resolve())
    else:
        with tempfile.TemporaryDirectory(prefix="resume-k8s-") as directory:
            execute(args, Path(directory))
