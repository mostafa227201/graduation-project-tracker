export AWS_PROFILE=floci AWS_PAGER="" MSYS_NO_PATHCONV=1
export AWS_DEFAULT_REGION=us-east-1
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
REGION=us-east-1
ACCOUNT=000000000000

PREFIX=gpt
SECRET_ID=gpt/app-secrets
EVENT_BUS=gpt-events
WEB_BUCKET=gpt-web
SUBMISSIONS_BUCKET=gpt-submissions
SNAPSHOTS_TABLE=gpt-risk-snapshots
TOPIC=gpt-review-notifications
TOPIC_ARN=arn:aws:sns:$REGION:$ACCOUNT:$TOPIC
INBOX_QUEUE=gpt-notifications-inbox
API_NAME=gpt-http-api
WEB_ORIGIN=http://localhost:4566

FN_S1=gpt-s1-projects
FN_S2=gpt-s2-milestones
FN_S3=gpt-s3-reviews

fn_arn() { echo "arn:aws:lambda:$REGION:$ACCOUNT:function:$1"; }
role_arn() { echo "arn:aws:iam::$ACCOUNT:role/$1-role"; }

ok() {
  local output
  if ! output=$("$@" 2>&1); then
    if echo "$output" | grep -qiE 'already exists|ResourceInUse|AlreadyExists|BucketAlreadyOwnedByYou|ResourceConflict|EntityAlreadyExists'; then
      echo "  (already exists, kept)"
    else
      echo "$output" >&2
      return 1
    fi
  fi
}

require_floci() {
  if ! aws s3 ls > /dev/null 2>&1; then
    echo "Floci is not running. Start Docker Desktop, then:"
    echo "  docker compose -f infra/floci/docker-compose.yml up -d"
    exit 1
  fi
}
