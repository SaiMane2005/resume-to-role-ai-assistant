# Kubernetes on Minikube

This runbook targets the existing single-node Minikube Docker profile with Kubernetes 1.34, 2 CPUs and 3 GiB of RAM. The deployment is private. The laptop reaches Nginx over a loopback-only Kubernetes port-forward.

```mermaid
flowchart LR
    Client["Browser or curl on localhost"] -->|"HTTPS via kubectl port-forward"| Front["frontend ClusterIP / Nginx"]
    Front -->|"HTTP /api, /health, /ready"| Back["backend ClusterIP / Express"]
    Back --> DB["Atlas in staging / disposable MongoDB in tests"]
    Back --> AI["Gemini in approved staging / in-process mock in tests"]
```

## Architecture and capacity

- [The base](../k8s/base) defines Nginx and Express Deployments, ClusterIP Services, and hashed ConfigMaps. Nginx uses the backend Service DNS name and the Service IP stays stable across Pod replacements. Keep the Services in place during normal updates. Nginx terminates TLS, serves SPA routes and forwards API and health requests on the same origin. The frontend image needs no rebuild for Kubernetes DNS.
- [The staging overlay](../k8s/overlays/staging) uses namespace `resume-to-role` and pins the AMD64 pair published for [successful main run 52690343306](https://github.com/SaiMane2005/resume-to-role-ai-assistant/actions/runs/52690343306). For an approved update, use the `staging-release.json` artifact from one successful push-to-main run and update both digest fields together. Verify that the artifact commit matches the run.
- [The test overlay](../k8s/overlays/test) uses namespace `resume-to-role-test`, synthetic accounts, a mock Gemini SDK and a disposable MongoDB on `emptyDir`. MongoDB is intentionally unauthenticated in this fixture. Use it on a trusted test cluster with synthetic data. Its data disappears when the MongoDB Pod is replaced.
- Both workloads start with one replica and use `maxSurge: 1` and `maxUnavailable: 0`. Startup and liveness use the local HTTP listener. API readiness checks MongoDB connectivity. Nginx readiness tests its HTTPS static endpoint, so the SPA can load when MongoDB is unavailable. If the API has no ready endpoints, Nginx can return a gateway error for the proxied health routes. Query the API Pod directly for diagnostics.
- Both application Pods use non-root numeric UIDs, a read-only root filesystem, `RuntimeDefault` seccomp, no privilege escalation, all capabilities dropped and no mounted ServiceAccount token. Namespace admission enforces the restricted Pod Security Standard. Nginx has a bounded writable temporary volume. Express has a 135-second termination grace period for endpoint removal and request draining.

| Workload | CPU request / limit | Memory request / limit |
| --- | ---: | ---: |
| Frontend | 50m / 250m | 48 MiB / 128 MiB |
| Backend | 150m / 750m | 192 MiB / 512 MiB |
| Disposable MongoDB | 100m / 500m | 256 MiB / 512 MiB |
| Staging steady state | 200m / 1,000m | 240 MiB / 640 MiB |
| Test steady state | 300m / 1,500m | 496 MiB / 1,152 MiB |
| Test with one backend surge Pod | 450m / 2,250m | 688 MiB / 1,664 MiB |

During a surge, CPU limits can exceed the Minikube container's 2-CPU quota. Kubernetes schedules using requests, and concurrent work may be throttled. The Docker-driver node can report the Docker VM's larger capacity, so check the Minikube container's CPU and memory limits when sizing the stack. Keep updates sequential on this laptop and measure real workload demand before changing limits.

## Security and PDF rendering

Kubernetes PDF generation is disabled. Nginx returns HTTP 503 with `PDF_RENDERING_DISABLED` for the generation route before sending work upstream. The backend has no renderer worker, IPC volume or renderer credentials. Its socket and Chromium executable settings point to absent paths on its read-only filesystem, preventing rendering if a cluster client bypasses Nginx. Resume text extraction and interview-report generation remain available. The existing Compose renderer keeps its networkless container, private Unix socket and Chromium seccomp settings.

Containers in the same Pod share networking. Minikube's kindnet installation has no verified NetworkPolicy enforcement for this setup. Neither the namespaces nor ClusterIP Services establish workload network isolation. The browser-to-Nginx hop uses TLS and the in-cluster Nginx-to-Express hop uses HTTP. Keep the test cluster trusted. Before enabling a worker, demonstrate network and credential isolation on the chosen runtime, including blocked IPv4, IPv6 and DNS egress, access limited to the intended IPC path, and successful PDF rendering with Chromium's PID and renderer sandbox active. A separate egress-restricted workload needs an enforced network boundary and a reviewed private IPC design before it can replace the Compose worker.

**Public deployment is blocked by the unresolved critical libxml2 CVE-2026-6653.** Track remediation and rescan the exact replacement image before public exposure. See the [container security review](container-security-review.md).

## Run the local integration test

Start from the repository root. The commands assume the image tags were built locally or loaded from the verified staging digests. Keep the context guard in the same terminal as the cluster commands.

```powershell
$context = 'minikube'
if ((kubectl config current-context) -ne $context) { throw 'Select the Minikube context first.' }
kubectl --context $context get nodes

docker build -t resume-to-role-k8s-backend:local ./Backend
docker build -t resume-to-role-k8s-frontend:local ./Frontend
```

Use the existing cached MongoDB digest where available. Downloading an absent image requires authorized registry access.

```powershell
$mongo = 'mongo:8.0@sha256:409c6c0c62512e19f2b24460e17d5114ed147d555ef4b782d72c902cb816c81c'
docker image inspect $mongo --format '{{.Id}}'
if ($LASTEXITCODE) { throw 'Load the pinned MongoDB image into Docker first.' }
docker tag $mongo resume-to-role-k8s-mongo:local

foreach ($app in @('backend','frontend','mongo')) {
    minikube -p $context image load "resume-to-role-k8s-${app}:local" --overwrite=true
    if ($LASTEXITCODE) { throw "Could not load $app into Minikube." }
}
python k8s/test-cluster.py --context $context
```

Python 3 and OpenSSL are required. The test can use OpenSSL bundled with Git for Windows. If Windows application control blocks the local executable, pass `--openssl-image resume-to-role-k8s-backend:local` to use a cached Linux image with OpenSSL and networking disabled. The test validates the resources against the API server, generates temporary TLS material and fixture credentials, checks HTTPS, auth, the Gemini mock, PDF denial, readiness, rolling replacement, rollback and self-healing. It cleans up the test namespace by default. To keep the Pods and a test certificate for inspection, use `--keep` with a new directory, for example `$env:TEMP\resume-k8s-tls`. The test refuses to overwrite an existing namespace.

If importing a GHCR image with `minikube image load` fails with a missing archive blob, the Minikube Docker driver can pull the digest in its node runtime. Confirm the node reports `containerd` before running these commands. Set `$reference` to the full GHCR digest reference from the staging overlay and `$app` to `backend` or `frontend`. This requires approved GHCR access from the node.

```powershell
kubectl --context $context get node minikube -o 'jsonpath={.status.nodeInfo.containerRuntimeVersion}'
docker exec minikube ctr -n k8s.io images pull --platform linux/amd64 $reference
docker exec minikube ctr -n k8s.io images tag --force $reference "docker.io/library/resume-to-role-k8s-${app}:local"
```

## Deploy staging after external access is approved

Use an existing dedicated Atlas staging database and least-privilege database user with a narrowly approved egress allowlist entry. Real Gemini use also requires its own approval. For an Atlas-only readiness run, use a synthetic non-empty Gemini key and limit requests to the health and readiness endpoints. Keep any credential and TLS files private and outside the repository. The backend env file uses plain `NAME=value` lines for `MONGO_URI`, `JWT_SECRET` and `GOOGLE_GENAI_API_KEY` with no shell quoting. Supply a TLS certificate valid for `localhost` and its private key. For local TLS testing, use a short-lived certificate and configure only your local test client to trust it.

```powershell
$context = 'minikube'
$ns = 'resume-to-role'
if ((kubectl config current-context) -ne $context) { throw 'Select the Minikube context first.' }

kubectl --context $context apply -f k8s/overlays/staging/namespace.yaml
kubectl --context $context -n $ns create secret generic backend-secrets --from-env-file="$privateBackendFile"
kubectl --context $context -n $ns create secret tls frontend-tls --cert="$tlsCert" --key="$tlsKey"
kubectl --context $context apply --dry-run=server --validate=strict -k k8s/overlays/staging
kubectl --context $context apply -k k8s/overlays/staging
foreach ($app in @('backend','frontend')) {
    kubectl --context $context -n $ns rollout status "deployment/$app" --timeout=180s
    if ($LASTEXITCODE) { throw "The $app deployment did not become ready." }
}
```

The staging overlay uses `IfNotPresent` for its immutable images. If a package is private, provision an approved, scoped registry pull Secret and reference it on the Pods, or preload the exact digest references into Minikube. Kubernetes stores and transports the application and TLS Secrets. Restrict access to the namespace and API server. Base64 encoding provides no encryption at rest. Secret updates require a controlled backend restart for environment changes and a frontend restart for certificate reload.

In another terminal, start the loopback tunnel. Use the matching namespace for a retained test deployment.

```powershell
kubectl --context minikube -n resume-to-role port-forward --address 127.0.0.1 svc/frontend 8443:8443
```

```powershell
curl.exe --cacert "$tlsCert" -i https://localhost:8443/health
curl.exe --cacert "$tlsCert" -i https://localhost:8443/ready
curl.exe --cacert "$tlsCert" -i https://localhost:8443/api/auth/get-me
```

Expect `200`, `200` and `401` after startup. A browser with local trust for the certificate can sign in at `https://localhost:8443` with Secure cookies. The tunnel selects a single frontend Pod. Reconnect the tunnel after that Pod is replaced.

## Operate and clean up

```powershell
kubectl --context $context -n $ns get pods,services,endpointslices
kubectl --context $context -n $ns get events --sort-by=.lastTimestamp
kubectl --context $context -n $ns logs deployment/backend --tail=30
kubectl --context $context -n $ns rollout history deployment/backend
kubectl --context $context -n $ns top pods
```

If the metrics API is unavailable, inspect requests and limits with `kubectl --context $context describe node minikube`. An authorized cluster administrator can read kubelet measurements via `kubectl --context $context get --raw /api/v1/nodes/minikube/proxy/stats/summary`. Check Pod events for pending scheduling, image pull errors and missing Secret references. For a MongoDB outage, inspect the backend Pod readiness directly and verify the approved Atlas path and credentials privately. For TLS errors, check the certificate name, trust, expiration and port-forward address.

To roll back, use `kubectl --context $context -n $ns rollout undo deployment/backend` and check rollout status. Use the frontend Deployment name for a frontend rollback. Kustomize keeps older hashed ConfigMaps available for retained revisions when applying without pruning. After an emergency rollback, align the overlay with the intended release before applying it again.

Stop the port-forward with Ctrl+C. Delete only the intended namespace after rechecking context. This deletes its Secrets and disposable data.

```powershell
if ((kubectl config current-context) -ne 'minikube') { throw 'Unexpected context.' }
kubectl --context minikube delete namespace resume-to-role-test
# For staging cleanup, use the staging namespace in a separate deliberate command.
# kubectl --context minikube delete namespace resume-to-role
```

CI runs strict server-side validation and the disposable integration test on an ephemeral kind cluster. The existing tests, audits, image scanning, publish permissions and deployment approvals still apply.
