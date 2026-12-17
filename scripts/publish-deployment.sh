#!/usr/bin/env bash
set -euo pipefail

script_directory=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec python3 -B "${script_directory}/deployment-release/publisher.py" "$@"
