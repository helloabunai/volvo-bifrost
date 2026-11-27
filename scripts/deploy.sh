#!/bin/sh
#
# Deploy volvo-bifrost from this Mac to the Synology NAS.
#
#   scripts/deploy.sh <ssh-host> [nas-dir]
#
# nas-dir defaults to /var/services/homes/alastairm/codeProjects/volvo-bifrost.
#
# 1. Sends every file git would track (tracked + untracked-but-not-ignored, so
#    .env.local, node_modules, dist and data stay here) as a tar stream over ssh.
#    No git, scp/SFTP or rsync needed on the NAS. Old copies of the code folders
#    are cleared first so deleted files don't linger; the NAS's .env.local is
#    never sent or touched.
# 2. Rebuilds and restarts the container there with docker compose (sudo, so
#    it may ask for the NAS password), then shows the last log lines.
#
# DRY_RUN=1 lists what would be sent and connects to nothing.
#
# shellcheck disable=SC2029 # $HOST/$DIR are meant to expand here, on the Mac.
set -eu

DEFAULT_DIR=/var/services/homes/alastairm/codeProjects/volvo-bifrost

usage() {
    echo "usage: $0 <ssh-host> [nas-dir]   (nas-dir defaults to $DEFAULT_DIR)" >&2
    exit 2
}

[ $# -ge 1 ] && [ $# -le 2 ] || usage
HOST=$1
DIR=${2:-$DEFAULT_DIR}
case $DIR in
    *\'*) echo "nas-dir must not contain a single quote" >&2; exit 2 ;;
esac

cd "$(git rev-parse --show-toplevel)"

if [ "${DRY_RUN:-0}" = 1 ]; then
    echo "Would send to $HOST:$DIR:"
    git ls-files -co --exclude-standard
    exit 0
fi

echo "==> Sending files to $HOST:$DIR"
# COPYFILE_DISABLE / --no-mac-metadata / --no-xattrs: no macOS ._ files or xattr headers for the NAS's tar to trip over.
git ls-files -co --exclude-standard -z \
    | COPYFILE_DISABLE=1 tar --no-mac-metadata --no-xattrs --null -T - -czf - \
    | ssh "$HOST" "mkdir -p '$DIR' && cd '$DIR' && rm -rf src test scripts docs homebridge-plugin && tar -xzf -"

echo "==> Rebuilding on $HOST (sudo may ask for the NAS password)"
# Synology keeps docker in /usr/local/bin, which non-interactive ssh sessions often leave off PATH.
ssh -t "$HOST" "
    export PATH=\"/usr/local/bin:\$PATH\"
    cd '$DIR' || exit 1
    if [ ! -f .env.local ]; then
        echo 'No .env.local in $DIR on $HOST. Create it there from .env.example (not a copy of the Mac one: its DATA_DIR is for local dev), then rerun.'
        exit 1
    fi
    # Any DATA_DIR other than /data puts the Volvo tokens outside the volume (and the app can't write there).
    if grep -E '^[[:space:]]*(export[[:space:]]+)?DATA_DIR=' .env.local \
        | grep -qvE '^[[:space:]]*(export[[:space:]]+)?DATA_DIR=\"?/data\"?[[:space:]]*\$'; then
        echo '.env.local in $DIR sets DATA_DIR. Remove that line: in the container, state must live in the /data volume.'
        exit 1
    fi
    DOCKER=\$(command -v docker) || { echo 'docker not found on the NAS (is Container Manager installed?)'; exit 1; }
    if \"\$DOCKER\" compose version >/dev/null 2>&1; then
        set -- \"\$DOCKER\" compose
    elif command -v docker-compose >/dev/null 2>&1; then
        set -- \"\$(command -v docker-compose)\"
    else
        echo 'docker compose is not available on the NAS: use the docker build / docker run steps in README.md'
        exit 1
    fi
    sudo \"\$@\" up -d --build && sudo \"\$@\" logs --tail 20
"
