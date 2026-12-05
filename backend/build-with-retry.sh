#!/bin/sh
# Retry only temporary dependency-server responses; compilation/test errors fail immediately.
set -u

attempt=1
delay=${BUILD_RETRY_BASE_SECONDS:-10}
case "$delay" in
    ''|*[!0-9]*) echo 'BUILD_RETRY_BASE_SECONDS must be a non-negative integer.' >&2; exit 2 ;;
esac
log=$(mktemp)
trap 'rm -f "$log"' EXIT HUP INT TERM

while true; do
    "$@" >"$log" 2>&1
    result=$?
    cat "$log"
    if [ "$result" -eq 0 ]; then
        exit 0
    fi
    if [ "$attempt" -ge 3 ] || ! grep -Eq 'Could not (GET|HEAD) .+Received status code (429|500|502|503|504)([^0-9]|$)' "$log"; then
        exit "$result"
    fi
    wait_seconds=$((delay * attempt))
    echo "Temporary dependency download failure; retrying in ${wait_seconds}s (${attempt}/2)." >&2
    sleep "$wait_seconds"
    attempt=$((attempt + 1))
done
