#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for STEP in 01-secrets 02-iam 03-resources 04-lambdas 05-api 06-events 07-website; do
  bash "infra/$STEP.sh"
  echo
done
bash infra/check.sh
