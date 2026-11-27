#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/_lib.sh"
require_floci
echo "=== [2/7] IAM roles ==="
for FN in $FN_S1 $FN_S2 $FN_S3; do
  echo "  $FN-role"
  ok aws iam create-role --role-name "$FN-role" \
    --assume-role-policy-document file://infra/iam/trust-lambda.json
  aws iam put-role-policy --role-name "$FN-role" --policy-name "$FN-least-privilege" \
    --policy-document "file://infra/iam/$FN-policy.json"
done
echo "[2/7] done"
