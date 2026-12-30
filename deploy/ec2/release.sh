#!/usr/bin/env bash
set -euo pipefail
umask 077

root=/opt/resume-to-role
state=/var/lib/resume-to-role
secrets=/etc/resume-to-role/backend.env
ca=/etc/resume-to-role/tls/ca.pem
[[ $EUID -eq 0 && -f $secrets && ! -L $secrets && $(stat -c '%u:%a' "$secrets") == 0:600 ]] ||
    { echo 'A root-owned staging environment file with mode 0600 is required.' >&2; exit 1; }
[[ -r $ca ]] && systemctl is-active --quiet resume-staging-tls.service ||
    { echo 'Start the private TLS gateway and install its CA certificate first.' >&2; exit 1; }
exec 9>"$state/deploy.lock"
flock -n 9 || { echo 'Another release is in progress.' >&2; exit 1; }
cd "$root"

digest() { [[ $1 =~ ^sha256:[0-9a-f]{64}$ ]]; }
compose() {
    local release=$1
    shift
    env -u BACKEND_DIGEST -u FRONTEND_DIGEST BACKEND_ENV_FILE="$secrets" \
        docker compose --env-file "$release" -f compose.deploy.yaml "$@"
}

apply_release() {
    local release=$1
    compose "$release" config --quiet &&
        compose "$release" pull --policy missing &&
        compose "$release" up -d --no-build --pull never --wait --wait-timeout 90 &&
        for endpoint in health ready; do
            curl --silent --show-error --fail --max-time 5 --retry 12 --retry-all-errors \
                --retry-delay 2 --noproxy '*' --cacert "$ca" --resolve staging.resume-to-role.test:8443:127.0.0.1 \
                "https://staging.resume-to-role.test:8443/$endpoint" >/dev/null || return 1
        done
}

next=$(mktemp "$state/release.XXXXXX")
trap 'rm -f -- "$next"' EXIT
case "${1:-}" in
    deploy)
        [[ $# -eq 3 ]] && digest "$2" && digest "$3" ||
            { echo 'Usage: release.sh deploy BACKEND_DIGEST FRONTEND_DIGEST' >&2; exit 1; }
        printf 'BACKEND_DIGEST=%s\nFRONTEND_DIGEST=%s\n' "$2" "$3" >"$next"
        ;;
    rollback)
        [[ $# -eq 1 && -f $state/previous ]] || { echo 'No previous verified release.' >&2; exit 1; }
        cp -- "$state/previous" "$next"
        ;;
    *) echo 'Use deploy or rollback.' >&2; exit 1 ;;
esac

if ! apply_release "$next"; then
    compose "$next" ps || true
    echo 'Release failed. Inspect service logs on the host.' >&2
    if [[ -f $state/current ]]; then
        echo 'Restoring the last healthy release.' >&2
        apply_release "$state/current" || echo 'Automatic recovery failed. Inspect the stack on the host.' >&2
    else
        compose "$next" stop
    fi
    exit 1
fi

if [[ -f $state/current ]] && ! cmp -s "$next" "$state/current"; then
    cp -- "$state/current" "$state/previous.new"
    mv -- "$state/previous.new" "$state/previous"
fi
mv -- "$next" "$state/current"
echo 'Private staging liveness and readiness checks passed.'
