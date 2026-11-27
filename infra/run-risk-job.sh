#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/_lib.sh"
require_floci
mkdir -p out
aws lambda invoke --function-name "$FN_S3" --cli-binary-format raw-in-base64-out \
  --payload '{"job":"risk-snapshot"}' out/risk-job.json > /dev/null
echo "Result:"; cat out/risk-job.json; echo
echo "Saved snapshots:"
aws dynamodb scan --table-name "$SNAPSHOTS_TABLE" --query 'Items[].[projectId.N, snapshotDate.S, level.S, score.N]' --output table
