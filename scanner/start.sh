#!/bin/sh
# Starts ClamAV and the HTTP service. If either stops, the container stops, so
# the host restarts it.
set -eu
CONF="${SCANNER_CONF_DIR:-/etc/scanner}"
DATA="${CLAMAV_DATA_DIR:-/var/lib/clamav}"

# clamd cannot start without signatures. A failed update is fine if there are some.
freshclam --config-file="$CONF/freshclam.conf" --stdout || ls "$DATA"/*.c?d >/dev/null 2>&1 || {
  echo "No virus signatures could be downloaded."; exit 1; }

clamd --config-file="$CONF/clamd.conf" &
CLAMD=$!
freshclam --daemon --config-file="$CONF/freshclam.conf" --stdout &
node "$(dirname "$0")/server.mjs" &
WEB=$!
trap 'kill $CLAMD $WEB 2>/dev/null; exit 0' TERM INT
while kill -0 $CLAMD 2>/dev/null && kill -0 $WEB 2>/dev/null; do sleep 5 & wait $!; done
echo "A scanner process stopped."; exit 1
