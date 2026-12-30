# Private staging deployment

Use this runbook after approving the destination and an image release. The current GitHub Actions pipeline publishes images. The deployment workflow requires a successful main-branch push run and an explicit environment approval. No hosted resources are created by these files.

## Architecture and security

Use `compose.deploy.yaml` by itself. It pulls AMD64 images from the existing GHCR repositories by digest and preserves the frontend's same-origin Nginx routing. Only Nginx publishes a port, on host loopback. Express runs in production mode with secure cookies. The frontend, API and PDF worker preserve their non-root image users. The API and renderer use a private Unix socket volume. The API mounts it read-only. The renderer has no IP network, carries no database credentials or Gemini keys, uses a read-only root filesystem with temporary writable space, and keeps the existing seccomp and no-new-privileges settings. Its browser also disables JavaScript and external page assets. Generated resumes should use inline styles and locally available fonts.

Use a new CI release containing `pdf-worker.js` and the deployment checks. The existing 80e13ef images predate that worker and its socket interface. The deployment will wait for the worker's health check before starting the API. Keep both image digests from one successful CI run.

**Approval boundary.** This is private staging only. The [container security review](container-security-review.md) records the unresolved critical libxml2 finding CVE-2026-6653. Trixie had no fixed package at review time. The runtime isolation reduces exposure while retaining the finding in Trivy. Patch and rescan before public deployment, or obtain a time-bounded security exception with an exposure review and compensating controls. [Debian advisory](https://security-tracker.debian.org/tracker/CVE-2026-6653)

## Prepare an approved EC2 host

1. Select a dedicated Ubuntu 24.04 AMD64 instance on an approved private network. Start with approximately 2 vCPUs and 4 GiB RAM for staging and measure real PDF load. Compose caps the API at 768 MiB, the renderer at 1 GiB with a 256 MiB shared-memory mount and one render at a time, and Nginx at 128 MiB. Leave capacity for Docker, the host and image layers.
2. Use a security group with no inbound rules and an approved outbound path for Systems Manager, signed Ubuntu repositories, GHCR, Atlas and Gemini. Use an SSM-managed instance with its own limited instance role and require IMDSv2 with response hop limit 1. Keep the backend port unpublished. [AWS Session Manager](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager.html)
3. Install this release's deployment files, including `Backend/chromium-seccomp.json`, at `/opt/resume-to-role`. Keep them root-owned and writable only by trusted administrators. Run `sudo bash /opt/resume-to-role/deploy/ec2/bootstrap.sh`. It installs Docker, the Compose plugin, and the dedicated loopback TLS service. It requires Docker Engine 28 or newer for loopback-only publishing. Validate that the host kernel permits the existing Chromium user namespace sandbox. [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/)
4. Make `/etc/resume-to-role/backend.env` a root-owned file with mode `0600`, using [the example](../deploy/ec2/backend.env.example). Use an isolated staging database and a dedicated Atlas database user limited to that database. Allow only the approved staging egress IP or use approved private connectivity. Preserve the JWT secret across staging releases for existing sessions. Use a dedicated Gemini key and verify model access and usage limits. Inject these values on the host. Keep them out of GHCR, repository variables, workflow logs, and rendered Compose output.
5. For private GHCR images, authenticate Docker as root on the host with an authorized account and a read-only package token via `docker login ghcr.io --password-stdin`. Use a credential helper where available and restrict the root Docker configuration. Public packages may be pulled anonymously. Docker socket access grants host-level control.
6. Install a certificate for `staging.resume-to-role.test` from an approved private CA at `/etc/resume-to-role/tls/fullchain.pem`, its restricted key at `/etc/resume-to-role/tls/privkey.pem`, and its CA certificate at `/etc/resume-to-role/tls/ca.pem`. Enable the private gateway using `sudo systemctl enable --now resume-staging-tls.service`. Map the hostname to loopback on the client and forward port 8443 over an approved SSM session. Open `https://staging.resume-to-role.test:8443` using a client that trusts the CA.

The release script sets `BACKEND_ENV_FILE` to the private host file and passes `BACKEND_DIGEST` and `FRONTEND_DIGEST` through a separate release file. Compose selects `NODE_ENV=production` and a fixed internal API port of 3000. Same-origin routes use an empty `CORS_ALLOWED_ORIGINS` and `TRUST_PROXY`; no frontend build credential or Gemini key is required. `PDF_RENDER_SOCKET` points at the private socket mount and is supplied by Compose.

```sh
aws ssm start-session --target "$INSTANCE_ID" \
  --document-name AWS-StartPortForwardingSession \
  --parameters '{"portNumber":["8443"],"localPortNumber":["8443"]}'
```

## Release, verify, and roll back

Download `staging-release.json` from a successful push-to-main CI run. Its backend and frontend values include the `sha256:` prefix. For an authorized manual release, run this on the staging host.

```sh
sudo bash /opt/resume-to-role/deploy/ec2/release.sh deploy "$BACKEND_DIGEST" "$FRONTEND_DIGEST"
```

The script pulls by digest, waits for Docker health checks, and checks API liveness and MongoDB readiness through the private TLS gateway. Confirm sign-in with a staging account through the SSM tunnel. Inspect TLS service status with `journalctl -u resume-staging-tls.service`. For container logs on the host use the following command. Review logs privately and redact sensitive data before sharing.

```sh
cd /opt/resume-to-role
sudo env BACKEND_ENV_FILE=/etc/resume-to-role/backend.env \
  docker compose --env-file /var/lib/resume-to-role/current -f compose.deploy.yaml logs --tail 80
```

The state file `current` becomes active only after both probes pass. A failed update attempts to restore the last healthy image pair. A failed first release stops its services. For operator rollback, run `sudo bash /opt/resume-to-role/deploy/ec2/release.sh rollback`. The script rechecks health and readiness. Rollback replaces app containers and preserves the external database. Confirm database compatibility before future releases that introduce migrations.

## Enable the approved GitHub Actions workflow

1. Keep repository variable `ENABLE_PRIVATE_STAGING_DEPLOY` unset until the host and security controls are approved. Set up a protected `private-staging` GitHub environment, restrict it to `main`, require an independent reviewer, and prevent self-review. If your GitHub plan cannot enforce required reviewers, leave automation disabled and use the approved manual host procedure.
2. After separate AWS approval, create the custom SSM command document `ResumeToRoleStagingRelease` version 1 from [the JSON template](../deploy/ec2/ssm-release.json). Use SSM Agent 3.3.2746.0 or newer for environment-variable parameter interpolation. Scope the GitHub OIDC role to the exact repository and `private-staging` environment subject, the approved region and instance, and this specific document for `ssm:SendCommand`. Permit `ssm:GetCommandInvocation` for status checks. Keep general shell documents out of the role. Enforce the environment approval before setting the enable variable. [SSM parameter handling](https://docs.aws.amazon.com/systems-manager/latest/userguide/parameter-troubleshooting.html)
3. Set environment variables `AWS_STAGING_REGION`, `AWS_STAGING_ROLE_ARN`, and `AWS_STAGING_INSTANCE_ID`. Set the repository enable variable to `true` only after the review. Dispatch **Private EC2 staging** from `main` with a successful main **CI/CD** run ID. The verifier requires the digest artifact from that run. An environment reviewer then approves the SSM command. The credentials are short-lived via OIDC. Registry credentials and application secrets stay on the host.

## Minimize EC2 staging costs

Stop the approved EBS-backed instance when idle. Start it before testing and recheck SSM reachability, Docker health, readiness, and egress access from the host. The Docker and TLS systemd services restart on boot. Container restart policies also apply, except to a service manually stopped via Compose. Stopping eliminates instance compute charges while stopped, and EBS, snapshots, retained public IPv4 addresses and separate networking services can still cost money. Recheck Atlas allowlisting if your egress address changes. Keep automated schedules and paid network services subject to separate approval. [EC2 stop and start](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/Stop_Start.html)

When authorized, use the EC2 console **Stop instance** and **Start instance** controls, or run the relevant pair below for the staging instance.

```sh
aws ec2 stop-instances --instance-ids "$INSTANCE_ID"
aws ec2 wait instance-stopped --instance-ids "$INSTANCE_ID"

aws ec2 start-instances --instance-ids "$INSTANCE_ID"
aws ec2 wait instance-status-ok --instance-ids "$INSTANCE_ID"
```

## Render assessment

Keep [the Blueprint example](../deploy/render/render.yaml.example) out of Render setup until approved. Its placeholders and stopped commands are deliberate. Render supports prebuilt image digests and registry credentials. A private backend also needs a same-region private endpoint and a frontend configured to proxy to that endpoint rather than relying on Compose DNS. Both example services are private. [Render prebuilt images](https://render.com/docs/deploying-an-image) · [Render private services](https://render.com/docs/private-services)

Render's free web tier is public, provides 512 MB RAM, and spins down when idle. Free compute cannot host the proposed private services. The current renderer has a 1 GiB memory budget. Review actual load before selecting a service plan. [Render free-tier limits](https://render.com/docs/free) · [Render compute plans](https://render.com/docs/compute-plans)

Render's documented service configuration does not establish an equivalent to the Compose seccomp profile, a networkless renderer, and the shared Unix socket volume. Even a persistent disk is scoped to a single service instance. Keep Render blocked until the platform can provide equivalent isolation and a sandboxed PDF smoke test passes. Keep HTTPS and restricted ingress when reconsidering the design. [Blueprint specification](https://render.com/docs/blueprint-spec) · [Persistent disk limitations](https://render.com/docs/disks)

## Local checks

Run `python deploy/test-deployment.py --config-only` for Compose validation with dummy values. The full command uses the two local CI image tags plus disposable MongoDB on an isolated network, with no published ports. It checks Secure cookies, the renderer namespace, seccomp/PID sandbox behavior and PDF transfer through the Unix socket. CI runs it before publishing.
