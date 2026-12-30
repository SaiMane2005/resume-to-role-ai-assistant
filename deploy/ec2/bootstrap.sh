#!/usr/bin/env bash
set -euo pipefail

[[ $EUID -eq 0 && $(uname -m) == x86_64 ]] || { echo 'Use root on a dedicated Ubuntu AMD64 staging host.' >&2; exit 1; }
. /etc/os-release
[[ $ID == ubuntu && $VERSION_ID == 24.04 ]] || { echo 'Ubuntu 24.04 is required.' >&2; exit 1; }
if systemctl is-active --quiet nginx.service; then
    echo 'An existing distribution Nginx service is active. Use a dedicated staging host.' >&2
    exit 1
fi
# Mask the distribution gateway before installation so its default listener never starts.
systemctl mask nginx.service
apt-get update
apt-get install -y --no-install-recommends docker.io docker-compose-v2 nginx curl
install -d -m 0700 /etc/resume-to-role /etc/resume-to-role/tls /var/lib/resume-to-role
systemctl enable --now docker.service
version=$(docker version --format '{{.Server.Version}}')
major=${version%%.*}
[[ $major =~ ^[0-9]+$ ]] && (( major >= 28 )) ||
    { echo 'Docker Engine 28 or newer is required for loopback-only publishing.' >&2; exit 1; }
docker compose version
install -m 0644 /opt/resume-to-role/deploy/ec2/resume-staging-tls.service /etc/systemd/system/resume-staging-tls.service
systemctl daemon-reload
echo 'Install the staging secrets and TLS certificate before starting the private TLS service.'
