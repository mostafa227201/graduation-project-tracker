#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/_lib.sh"
require_floci
echo "=== [5/7] API Gateway: $API_NAME ==="

API_ID=$(aws apigatewayv2 get-apis --query "Items[?Name=='$API_NAME'].ApiId | [0]" --output text)
if [ -z "$API_ID" ] || [ "$API_ID" = "None" ]; then
  API_ID=$(aws apigatewayv2 create-api --name "$API_NAME" --protocol-type HTTP --query ApiId --output text)
  aws apigatewayv2 create-stage --api-id "$API_ID" --stage-name '$default' --auto-deploy > /dev/null
  echo "  created $API_ID"
else
  echo "  reusing $API_ID"
fi

integration_for() {
  local uri; uri=$(fn_arn "$1")
  local id; id=$(aws apigatewayv2 get-integrations --api-id "$API_ID" \
    --query "Items[?IntegrationUri=='$uri'].IntegrationId | [0]" --output text)
  if [ -z "$id" ] || [ "$id" = "None" ]; then
    id=$(aws apigatewayv2 create-integration --api-id "$API_ID" --integration-type AWS_PROXY \
      --payload-format-version 2.0 --integration-uri "$uri" --query IntegrationId --output text)
  fi
  echo "$id"
}
declare -A INT=( [s1]="$(integration_for $FN_S1)" [s2]="$(integration_for $FN_S2)" [s3]="$(integration_for $FN_S3)" )

ROUTES="
s1 GET    /api/health
s1 POST   /api/auth/register
s1 POST   /api/auth/login
s1 GET    /api/auth/me
s1 GET    /api/projects
s1 POST   /api/projects
s1 GET    /api/projects/{id}
s1 PUT    /api/projects/{id}
s1 PATCH  /api/projects/{id}/supervision
s1 PATCH  /api/projects/{id}/supervisor
s1 DELETE /api/projects/{id}/members/me
s1 GET    /api/projects/{id}/repo-activity
s1 GET    /api/projects/{id}/invitations
s1 POST   /api/projects/{id}/invitations
s1 DELETE /api/projects/{id}/invitations/{invitationId}
s1 GET    /api/invitations/mine
s1 PATCH  /api/invitations/{id}
s1 GET    /api/supervisors
s1 GET    /api/users
s1 POST   /api/users
s1 PATCH  /api/users/{id}/status
s2 GET    /api/milestones
s2 GET    /api/milestones/{id}
s2 POST   /api/milestones/{id}/upload-url
s2 POST   /api/milestones/{id}/submissions
s2 DELETE /api/milestones/{id}/submissions/latest
s2 GET    /api/submissions/{id}/download
s2 GET    /api/milestone-deadlines
s2 PUT    /api/milestone-deadlines/{year}
s3 GET    /api/reviews
s3 POST   /api/reviews
s3 GET    /api/issues
s3 POST   /api/issues
s3 PATCH  /api/issues/{id}
s3 GET    /api/reports/risk
s3 GET    /api/reports/risk/history
s3 POST   /api/reports/risk/snapshot
"

EXISTING=$(aws apigatewayv2 get-routes --api-id "$API_ID" --query 'Items[].RouteKey' --output text | tr '\t' '\n')
declare -A SEEN_PATH=()
added=0
add_route() {
  local key="$1" target="$2"
  if ! grep -qxF "$key" <<< "$EXISTING"; then
    aws apigatewayv2 create-route --api-id "$API_ID" --route-key "$key" --target "integrations/$target" > /dev/null
    added=$((added + 1))
  fi
}
while read -r SVC METHOD ROUTE_PATH; do
  [ -z "${SVC:-}" ] && continue
  add_route "$METHOD $ROUTE_PATH" "${INT[$SVC]}"
  if [ -z "${SEEN_PATH[$ROUTE_PATH]:-}" ]; then
    SEEN_PATH[$ROUTE_PATH]=1
    add_route "OPTIONS $ROUTE_PATH" "${INT[$SVC]}"
  fi
done <<< "$ROUTES"
echo "  routes added: $added (total $(aws apigatewayv2 get-routes --api-id "$API_ID" --query 'length(Items)' --output text))"

for FN in $FN_S1 $FN_S2 $FN_S3; do
  aws lambda add-permission --function-name "$FN" --statement-id apigw-invoke \
    --action lambda:InvokeFunction --principal apigateway.amazonaws.com \
    --source-arn "arn:aws:execute-api:$REGION:$ACCOUNT:$API_ID/*" > /dev/null 2>&1 || true
done

API_URL="http://$API_ID.execute-api.localhost.floci.io:4566"
echo "$API_URL" > infra/.api-url
echo "  API_URL=$API_URL"
echo "[5/7] done"
