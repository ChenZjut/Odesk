#!/bin/bash
set -e

ODESK_SERVER_PORT=${ODESK_SERVER_PORT:-9090}
if [[ ! "$ODESK_SERVER_PORT" =~ ^[0-9]+$ ]] ||
   [ "$ODESK_SERVER_PORT" -lt 1 ] || [ "$ODESK_SERVER_PORT" -gt 65535 ]; then
  echo "Error: ODESK_SERVER_PORT must be an integer between 1 and 65535." >&2
  exit 1
fi

# Compose runs initialization separately. Standalone containers and older
# Compose files still use this entrypoint to prepare their persistent data.
if [ "${1:-}" != "--skip-init" ]; then
  /docker/init.sh
fi

exec /odesk-server/odesk_server "$ODESK_SERVER_PORT"
