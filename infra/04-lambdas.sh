#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/_lib.sh"
require_floci
echo "=== [4/7] Lambda functions ==="

(cd backend && npm install --no-audit --no-fund --loglevel=error && npm run zip --silent)

COMMON="APP_SECRET_ID=$SECRET_ID,NODE_ENV=production,CORS_ORIGINS=$WEB_ORIGIN"
declare -A ENVS=(
  [$FN_S1]="$COMMON,EVENT_BUS_NAME=$EVENT_BUS"
  [$FN_S2]="$COMMON,EVENT_BUS_NAME=$EVENT_BUS,SUBMISSIONS_BUCKET=$SUBMISSIONS_BUCKET,S3_PUBLIC_ENDPOINT=$WEB_ORIGIN"
  [$FN_S3]="$COMMON,REVIEW_TOPIC_ARN=$TOPIC_ARN,SNAPSHOTS_TABLE=$SNAPSHOTS_TABLE"
)
declare -A HANDLERS=(
  [$FN_S1]="lambdas/s1-projects.handler"
  [$FN_S2]="lambdas/s2-milestones.handler"
  [$FN_S3]="lambdas/s3-reviews.handler"
)

for FN in $FN_S1 $FN_S2 $FN_S3; do
  echo "  $FN  (${HANDLERS[$FN]})"
  if aws lambda get-function --function-name "$FN" > /dev/null 2>&1; then
    aws lambda update-function-code --function-name "$FN" --zip-file fileb://backend/lambda.zip > /dev/null
    aws lambda wait function-updated-v2 --function-name "$FN"
    aws lambda update-function-configuration --function-name "$FN" \
      --runtime nodejs24.x --handler "${HANDLERS[$FN]}" --role "$(role_arn "$FN")" \
      --timeout 15 --memory-size 256 --environment "Variables={${ENVS[$FN]}}" > /dev/null
    aws lambda wait function-updated-v2 --function-name "$FN"
  else
    aws lambda create-function --function-name "$FN" \
      --runtime nodejs24.x --handler "${HANDLERS[$FN]}" --role "$(role_arn "$FN")" \
      --zip-file fileb://backend/lambda.zip --timeout 15 --memory-size 256 \
      --environment "Variables={${ENVS[$FN]}}" > /dev/null
  fi
  aws lambda wait function-active-v2 --function-name "$FN"
done
echo "[4/7] done"
