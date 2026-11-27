#!/usr/bin/env bash
source "$(dirname "$0")/_lib.sh"
require_floci
PASS=0; FAIL=0
pass() { echo "  OK    $1"; PASS=$((PASS + 1)); }
fail() { echo "  FAIL  $1"; FAIL=$((FAIL + 1)); }
check() { local name="$1"; shift; if "$@" > /dev/null 2>&1; then pass "$name"; else fail "$name"; fi; }

echo "Secrets Manager"
check "secret $SECRET_ID exists (value not shown)" aws secretsmanager describe-secret --secret-id "$SECRET_ID"

echo "IAM"
for FN in $FN_S1 $FN_S2 $FN_S3; do check "role $FN-role with its own policy" aws iam get-role-policy --role-name "$FN-role" --policy-name "$FN-least-privilege"; done

echo "Lambda"
mkdir -p out
for FN in $FN_S1 $FN_S2 $FN_S3; do
  STATE=$(aws lambda get-function --function-name "$FN" --query 'Configuration.[State,Handler]' --output text 2>/dev/null)
  [ "${STATE%%[[:space:]]*}" = "Active" ] && pass "$FN active ($(echo $STATE | cut -d' ' -f2))" || fail "$FN active"
  ENVKEYS=$(aws lambda get-function-configuration --function-name "$FN" --query 'keys(Environment.Variables)' --output text 2>/dev/null)
  if echo "$ENVKEYS" | grep -qE 'DATABASE_URL|JWT_SECRET|TURNSTILE_SECRET|GITHUB_TOKEN'; then fail "$FN has a secret in its environment"; else pass "$FN environment has no secrets"; fi
  aws lambda invoke --function-name "$FN" --cli-binary-format raw-in-base64-out \
    --payload file://infra/events/health.json out/health-$FN.json > /dev/null 2>&1
  grep -q '\\"status\\":\\"ok\\"' out/health-$FN.json && pass "$FN answers /api/health" || fail "$FN answers /api/health ($(head -c 200 out/health-$FN.json 2>/dev/null))"
done

echo "API Gateway"
API_ID=$(aws apigatewayv2 get-apis --query "Items[?Name=='$API_NAME'].ApiId | [0]" --output text)
if [ -n "$API_ID" ] && [ "$API_ID" != "None" ]; then
  API_URL="http://$API_ID.execute-api.localhost.floci.io:4566"
  pass "$API_NAME ($(aws apigatewayv2 get-routes --api-id "$API_ID" --query 'length(Items)' --output text) routes)"
  BODY=$(curl -s "$API_URL/api/health"); echo "$BODY" | grep -q '"status":"ok"' && pass "GET $API_URL/api/health" || fail "GET /api/health through the gateway: $BODY"
  CODE=$(curl -s -o /dev/null -w '%{http_code}' "$API_URL/api/projects"); [ "$CODE" = "401" ] && pass "GET /api/projects without login -> 401" || fail "GET /api/projects without login gave $CODE"
  CODE=$(curl -s -o /dev/null -w '%{http_code}' "$API_URL/api/reports/risk"); [ "$CODE" = "401" ] && pass "GET /api/reports/risk (S3 function) without login -> 401" || fail "S3 route gave $CODE"
  CODE=$(curl -s -o /dev/null -w '%{http_code}' "$API_URL/api/milestone-deadlines"); [ "$CODE" = "401" ] && pass "GET /api/milestone-deadlines (S2 function) without login -> 401" || fail "S2 route gave $CODE"
  ORIGIN=$(curl -s -o /dev/null -D - -H 'Origin: https://evil.example' "$API_URL/api/health" | grep -ci 'access-control-allow-origin')
  [ "$ORIGIN" = "0" ] && pass "CORS refuses an unknown website" || fail "CORS allowed https://evil.example"
else
  fail "$API_NAME exists"
fi

echo "Storage and messaging"
check "S3 bucket $WEB_BUCKET" aws s3api head-bucket --bucket "$WEB_BUCKET"
check "S3 bucket $SUBMISSIONS_BUCKET" aws s3api head-bucket --bucket "$SUBMISSIONS_BUCKET"
check "CORS on $SUBMISSIONS_BUCKET" aws s3api get-bucket-cors --bucket "$SUBMISSIONS_BUCKET"
check "DynamoDB $SNAPSHOTS_TABLE" aws dynamodb describe-table --table-name "$SNAPSHOTS_TABLE"
check "SNS $TOPIC" aws sns get-topic-attributes --topic-arn "$TOPIC_ARN"
check "SQS $INBOX_QUEUE" aws sqs get-queue-url --queue-name "$INBOX_QUEUE"
check "EventBridge bus $EVENT_BUS" aws events describe-event-bus --name "$EVENT_BUS"
check "rule gpt-project-accepted -> S2" aws events describe-rule --name gpt-project-accepted --event-bus-name "$EVENT_BUS"
check "rule gpt-milestone-submitted -> S3" aws events describe-rule --name gpt-milestone-submitted --event-bus-name "$EVENT_BUS"
check "schedule gpt-nightly-risk -> S3" aws events describe-rule --name gpt-nightly-risk
for FN in $FN_S1 $FN_S2 $FN_S3; do check "log group /aws/lambda/$FN" aws logs describe-log-streams --log-group-name "/aws/lambda/$FN" --max-items 1; done

echo "Website"
CODE=$(curl -s -o /dev/null -w '%{http_code}' "$WEB_ORIGIN/$WEB_BUCKET/index.html")
[ "$CODE" = "200" ] && pass "$WEB_ORIGIN/$WEB_BUCKET/index.html" || fail "website gave $CODE"

echo
echo "$PASS passed, $FAIL failed"
echo "Website:  $WEB_ORIGIN/$WEB_BUCKET/index.html"
[ -n "${API_URL:-}" ] && echo "API:      $API_URL"
echo "Console:  http://localhost:4566/_floci/ui"
[ "$FAIL" = "0" ]
