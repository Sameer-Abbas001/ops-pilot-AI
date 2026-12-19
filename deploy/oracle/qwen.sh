#!/bin/sh
# Reuse the existing Compose project, network, secrets and volumes during upgrades.
set -eu
export OPS_PILOT_FAMILY=qwen
exec sh "$(dirname "$0")/gemma.sh" "$@"
