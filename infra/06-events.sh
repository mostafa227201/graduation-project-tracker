#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/_lib.sh"
require_floci
echo "=== [6/7] EventBridge rules ==="

connect() {
  local targets
  if [ -n "${5:-}" ]; then
    targets=$(printf '[{"Id":"%s","Arn":"%s","Input":"%s"}]' "$2" "$(fn_arn "$2")" "${5//\"/\\\"}")
  else
    targets=$(printf '[{"Id":"%s","Arn":"%s"}]' "$2" "$(fn_arn "$2")")
  fi
  aws events put-targets --event-bus-name "$4" --rule "$1" --targets "$targets" > /dev/null
  aws lambda add-permission --function-name "$2" --statement-id "$3" \
    --action lambda:InvokeFunction --principal events.amazonaws.com \
    --source-arn "arn:aws:events:$REGION:$ACCOUNT:rule/$( [ "$4" = default ] || echo "$4/")$1" > /dev/null 2>&1 || true
  echo "  $1 -> $2"
}

aws events put-rule --name gpt-project-accepted --event-bus-name "$EVENT_BUS" \
  --event-pattern '{"source":["gpt.s1-projects"],"detail-type":["ProjectAccepted"]}' > /dev/null
connect gpt-project-accepted "$FN_S2" events-project-accepted "$EVENT_BUS"

aws events put-rule --name gpt-milestone-submitted --event-bus-name "$EVENT_BUS" \
  --event-pattern '{"source":["gpt.s2-milestones"],"detail-type":["MilestoneSubmitted"]}' > /dev/null
connect gpt-milestone-submitted "$FN_S3" events-milestone-submitted "$EVENT_BUS"

aws events put-rule --name gpt-nightly-risk --schedule-expression 'cron(0 1 * * ? *)' > /dev/null
connect gpt-nightly-risk "$FN_S3" events-nightly-risk default '{"job":"risk-snapshot"}' \
  || echo "  (this Floci version could not attach the schedule; run it by hand: bash infra/run-risk-job.sh)"
echo "[6/7] done"
