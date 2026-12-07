#!/usr/bin/env bash
set -eu
script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
cd "$script_dir"
if ! command -v node >/dev/null 2>&1; then
  echo 'Install Node.js 22.12 or newer, then run this script again.' >&2
  exit 1
fi
node bin/robustotp.js init "$@"
