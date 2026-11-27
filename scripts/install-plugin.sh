#!/bin/sh
#
# Install (or update) the private Homebridge plugin on the Homebridge host.
#
#   scripts/install-plugin.sh <ssh-host>
#
# 1. Builds and packs homebridge-plugin/ here (npm pack).
# 2. Streams the tarball over ssh to /tmp/homebridge-volvo-bifrost.tgz on the host
#    (world-readable, so the homebridge user can read it).
# 3. Opens the Synology Homebridge shell (sudo hb-shell). It's interactive, so
#    the script prints the commands to run there instead of typing them itself.
#    The install uses npm directly: `hb-service add` / `hb-service restart`
#    segfault in hb-shell on the Synology package.
#
# DRY_RUN=1 builds and lists what's in the package, and connects to nothing.
#
# The plugin is private: if the Homebridge UI ever offers an "update" for
# homebridge-volvo-bifrost, that's someone else's package. Ignore it.
#
# shellcheck disable=SC2029 # $REMOTE is meant to expand here, on this machine.
set -eu

[ $# -eq 1 ] || { echo "usage: $0 <ssh-host>" >&2; exit 2; }
HOST=$1
REMOTE=/tmp/homebridge-volvo-bifrost.tgz

cd "$(git rev-parse --show-toplevel)/homebridge-plugin"

echo "==> Building the plugin"
npm ci --silent
npm run build --silent
TARBALL=$(npm pack --silent)
trap 'rm -f "$TARBALL"' EXIT

if [ "${DRY_RUN:-0}" = 1 ]; then
    echo "Would install $TARBALL containing:"
    tar -tzf "$TARBALL"
    exit 0
fi

echo "==> Copying $TARBALL to $HOST:$REMOTE"
ssh "$HOST" "cat > $REMOTE && chmod 644 $REMOTE" < "$TARBALL"

cat <<EOF
==> Opening the Homebridge shell on $HOST (sudo may ask for the password). Run:

    npm install --save $REMOTE
    exit

Then restart Homebridge (the restart button in the Homebridge UI, or
"sudo synopkg restart homebridge" over ssh). First install only: set up the
plugin in the Homebridge UI (Plugins > Volvo Bifrost > Settings) with the URL
http://127.0.0.1:8090 and the API_TOKEN.
EOF
# Full path: non-interactive ssh sessions on Synology don't have /usr/local/bin on PATH.
ssh -t "$HOST" "sudo /usr/local/bin/hb-shell"
