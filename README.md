# Resume to Role AI Assistant

For deployment preparation, see the [private EC2 staging runbook and Render assessment](docs/private-deployment.md).

## Run on Kubernetes

The [Minikube runbook](docs/kubernetes.md) covers the private Kustomize deployment, loopback HTTPS and a disposable test stack with mocked Gemini. Staging pins the verified GHCR frontend and backend images by digest. PDF generation is disabled on Kubernetes pending verified worker isolation. The unresolved critical libxml2 finding remains a public deployment blocker.

## Run with Docker Compose

Start Docker Desktop in Linux container mode, or use Docker Engine with the Compose plugin. Compose publishes the frontend at [http://localhost:8082](http://localhost:8082). Nginx serves the React build and forwards API and health requests to the backend on the project network. Only the frontend publishes a host port. MongoDB Atlas stays external.

Use your existing `Backend/src/.env`, or copy `Backend/.env.example` there and fill in the private values. For Compose, set `MONGO_URI` to the Atlas URI for the intended database. Use an Atlas database user and allow access from the machine running Docker. The following values are placeholders.

```dotenv
MONGO_URI='mongodb+srv://<db-user>:<url-encoded-password>@<cluster-host>/<database>'
JWT_SECRET='<private-signing-secret>'
GOOGLE_GENAI_API_KEY='<private-gemini-api-key>'
```

Compose reads this file at container startup and only passes it to the backend. Keep it out of Git and limit access to it and the Docker daemon. Use single quotes if a Compose value contains literal dollar signs. `BACKEND_ENV_FILE` can select a different runtime file. The local Compose stack defaults to development cookie settings for HTTP on loopback. For an HTTPS deployment, set `BACKEND_NODE_ENV=production` and supply all three values above. Optional `BACKEND_PORT` changes the port shared by the backend container and Nginx. The browser address stays on port 8082.

Run these commands from the repository root.

```powershell
docker compose config --quiet
docker compose build
docker compose up -d --wait
docker compose ps
curl.exe -i http://localhost:8082/health
curl.exe -i http://localhost:8082/ready
curl.exe -i http://localhost:8082/api/auth/get-me
```

The health request should return `200`. Readiness returns `200` once Atlas connects. If it stays at `503`, check the Atlas network access list, database credentials, and backend logs with `docker compose logs --tail 30 backend`. An unauthenticated `get-me` request should return `401`. This confirms Nginx is reaching Express. Run `docker compose stop` to stop these services.

Nginx allows up to 8 MiB for the full request, including multipart fields. The backend enforces the 3 MiB resume limit. Nginx waits up to 125 seconds between upstream reads so it can accommodate the existing Gemini request timeout.

Compose applies `Backend/chromium-seccomp.json` so Chromium can create the namespaces needed for its Linux sandbox. The profile adds Chromium's user, PID, and network namespace rules to Docker's default syscall allowlist. Chromium and Node run as the image's non-root user. A Linux deployment must support unprivileged user namespaces and apply the same profile. The bundled profile is adapted from [Moby's Apache-2.0 seccomp profile](https://github.com/moby/profiles/blob/8c7b0d245fcc96dcb12ded02e1c2a976933cda90/seccomp/default.json), with the license in `Backend/chromium-seccomp.LICENSE`.

The backend image uses npm in its Node 24 build stage. Its Debian 13 runtime starts the same Node entry point used by local `npm start` and uses Debian's Chromium Headless Shell for rendering. The frontend runtime removes unused Nginx modules, refreshes the Alpine packages, and runs Nginx as its unprivileged user.

See the [container security review](docs/container-security-review.md) for the Bookworm-to-Trixie comparison, advisory inventory, and public deployment recommendation.

## Run locally

Use Node 22.18 or newer in the Node 22 series, or Node 24 or newer. If you have no local backend environment file yet, copy `Backend/.env.example` to `Backend/src/.env` and fill in your private settings. Existing shell environment variables take precedence. The backend can run locally without a Gemini key for authentication and health checks. AI features require a key.

Open two terminals at the repository root.

```sh
cd Backend
npm ci
npm run dev
```

```sh
cd Frontend
npm ci
npm run dev
```

Open the URL printed by Vite. Vite forwards `/api` to the backend at port 3000 by default. If you change the backend port, set `DEV_API_PROXY_TARGET` to the matching origin in `Frontend/.env.local`. Run `npm start` in `Backend` to start without file watching. Run `npm run build` in `Frontend` to produce `Frontend/dist`.

## Production configuration

Set backend variables in the process environment. Use `NODE_ENV=production` to issue Secure cookies. Set `MONGO_URI`, `JWT_SECRET`, and `GOOGLE_GENAI_API_KEY` through the deployment's secret store. Keep all backend credentials out of frontend environment files. Vite's `VITE_API_ORIGIN` is a public build-time value.

For the standard deployment, serve the frontend over HTTPS and forward `/api/` to the backend with its path intact. Leave `VITE_API_ORIGIN` and `CORS_ALLOWED_ORIGINS` empty. For a same-site frontend hosted at a different origin, set the public API origin at build time and add the exact frontend origin to `CORS_ALLOWED_ORIGINS`. Session cookies use SameSite=Lax, so this configuration is intended for same-site browsers.

The backend pins `@google/genai` 3.12.0 and explicitly selects the Gemini Developer API `v1beta` endpoint for `gemini-3-flash-preview`. The SDK supports Node 22 and newer. Interview reports and resume PDFs use structured JSON and disable automatic continuation, so a provider continuation token does not start another generation request. An incomplete JSON response still returns `INVALID_AI_RESPONSE`. Offline regressions verify the endpoint, response handling and PDF worker handoff with synthetic data. Live model availability and acceptance of the exact schemas depend on the Gemini project and should be verified in an approved environment before changing the API version or model.

The app ignores forwarded proxy headers by default. The Secure cookie setting already works with HTTPS terminated at the proxy. If Express needs forwarded client addresses or scheme information, set `TRUST_PROXY` to the actual proxy IPs or narrowly scoped private CIDRs, and restrict direct network access to the backend. Configure the trusted proxy to replace incoming `X-Forwarded-For`, `X-Forwarded-Host`, and `X-Forwarded-Proto` headers.

Authentication uses the HttpOnly session cookie. To sign out, send a credentialed POST to `/api/auth/logout`. Login and registration return user details while setting the cookie.

## Health checks

```sh
curl -i http://127.0.0.1:3000/health
curl -i http://127.0.0.1:3000/ready
```

Use the configured backend port in these commands. Health returns 200 as soon as HTTP is listening. Readiness returns 503 until MongoDB connects, and returns 503 again if MongoDB disconnects or shutdown begins. Shutdown stops new connections, gives active HTTP requests up to `SHUTDOWN_TIMEOUT_MS` to finish, then closes MongoDB. The total process deadline includes an additional five seconds for cleanup.

## Regression checks

Run `npm test` in `Backend` and `npm run lint` and `npm run build` in `Frontend`. After the build, run `npm run test:browser` in `Backend`. The browser regression uses a build with the default same-origin API setting. Run `npm audit` from each app directory.

## GitHub Actions and container releases

The `CI/CD` workflow runs on pull requests targeting `main`, pushes to `main`, and manual runs from the Actions tab. Only a successful push run on `main` can publish packages.

1. **Test the application.** Node 24 matches the Dockerfiles. CI caches npm downloads for both lockfiles, uses `npm ci`, runs the backend test suite with mocked services, and lints and builds the frontend.
2. **Build and test images.** Buildx builds both Linux AMD64 images and caches the application build stages. The runtime stages refresh packages from the supported distribution repositories. Updates to the shared cache come from pushes to `main`. Compose validates quietly and starts the images on a private, egress-disabled network with disposable MongoDB. Checks cover Nginx, health, readiness, cookie authentication, the browser regression, and readable PDF rendering with Chromium's renderer sandbox enabled. The test stack is removed after the run.
3. **Scan and publish.** Trivy scans the source tree and both image archives. The publish job receives those same archives after the required checks pass. It publishes full commit-SHA tags, then updates `latest` if the commit is still the tip of `main`. Use the SHA tags to pull a matching frontend and backend.

### Security gates

- **npm audit** covers runtime and development dependencies in both apps. High and critical findings fail the job. Lower-severity findings remain visible in the audit output.
- **Trivy** scans for vulnerable dependencies, secrets, and configuration issues. High and critical vulnerabilities with a scanner-reported fixed version block publication. High and critical secret findings or misconfigurations also block publication. Unfixed high and critical vulnerabilities appear in the Actions summary for review. The summary includes counts for lower severities. Raw scanner reports and secret match contents stay off the logs and artifact store.
- Registry, scanner, and test errors fail the run. Investigate unresolved findings in the relevant job summary or npm audit output, then update the affected package, base image, or configuration and rerun the checks.

The [security monitoring runbook](docs/security-monitoring.md) covers weekly rescans of the last verified GHCR release, vulnerability and fix-availability reports, CVE-2026-6653, and Dependabot review.

### Repository and package settings

Enable GitHub Actions and permit the pinned GitHub and Docker actions in the repository or organization policy. Use the standard `ubuntu-24.04` GitHub-hosted runner. Keep the workflow default token permissions at read-only. The publish job explicitly requests `packages: write` and `contents: read` for the built-in `GITHUB_TOKEN`. Test jobs use no production secrets or custom repository secrets.

For existing GHCR packages with these names, grant this repository write access under each package’s **Manage Actions access** settings. Package visibility controls who can pull the images. For private images, sign in to `ghcr.io` with a GitHub account that has package read access and a classic token with `read:packages`, passed through `docker login --password-stdin`.

```sh
docker pull ghcr.io/saimane2005/resume-to-role-ai-assistant-backend:latest
docker pull ghcr.io/saimane2005/resume-to-role-ai-assistant-frontend:latest
```

Replace `latest` with the full commit SHA shown in the successful Actions run to pull a specific build.

### Run, check and troubleshoot

1. Open a pull request into `main`. In **Actions → CI/CD**, open the run and review both validation jobs and the Trivy job summary. Require both validation checks in the branch rules for `main`.
2. Merge a passing PR through your normal review process. The resulting push runs the checks again, then publishes both packages. Inspect the **Publish verified images to GHCR** job and the repository’s **Packages** page.
3. Once the workflow is on the default branch, use **Actions → CI/CD → Run workflow** to run validation manually.

If the browser fails to launch, inspect the Docker Compose logs and verify the runner supports unprivileged user namespaces and uses the repository’s Chromium seccomp profile. If readiness stays at `503`, check the disposable MongoDB health log and the container network. If publishing returns `403`, check the package’s Actions access and organization publishing policy. If the verified image artifact expired, rerun all jobs to rebuild and rescan it.
