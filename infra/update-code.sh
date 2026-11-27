#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash infra/04-lambdas.sh
bash infra/07-website.sh
