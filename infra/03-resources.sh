#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/_lib.sh"
require_floci
echo "=== [3/7] S3, DynamoDB, SNS, EventBridge bus, CloudWatch Logs ==="

echo "  S3 $WEB_BUCKET"
ok aws s3 mb "s3://$WEB_BUCKET"

echo "  S3 $SUBMISSIONS_BUCKET (private)"
ok aws s3 mb "s3://$SUBMISSIONS_BUCKET"
aws s3api put-public-access-block --bucket "$SUBMISSIONS_BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true > /dev/null 2>&1 \
  || echo "  (public access block not supported by this Floci version; the bucket has no public policy anyway)"
aws s3api put-bucket-encryption --bucket "$SUBMISSIONS_BUCKET" --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}' > /dev/null 2>&1 \
  || echo "  (default encryption not supported by this Floci version)"
aws s3api put-bucket-cors --bucket "$SUBMISSIONS_BUCKET" --cors-configuration file://infra/iam/submissions-bucket-cors.json

echo "  DynamoDB $SNAPSHOTS_TABLE"
ok aws dynamodb create-table --table-name "$SNAPSHOTS_TABLE" \
  --attribute-definitions AttributeName=projectId,AttributeType=N AttributeName=snapshotDate,AttributeType=S \
  --key-schema AttributeName=projectId,KeyType=HASH AttributeName=snapshotDate,KeyType=RANGE \
  --billing-mode PAY_PER_REQUEST
aws dynamodb wait table-exists --table-name "$SNAPSHOTS_TABLE"

echo "  SNS $TOPIC (+ SQS $INBOX_QUEUE)"
aws sns create-topic --name "$TOPIC" > /dev/null
QUEUE_URL=$(aws sqs create-queue --queue-name "$INBOX_QUEUE" --query QueueUrl --output text)
QUEUE_ARN=$(aws sqs get-queue-attributes --queue-url "$QUEUE_URL" --attribute-names QueueArn --query Attributes.QueueArn --output text)
if ! aws sns list-subscriptions-by-topic --topic-arn "$TOPIC_ARN" --query 'Subscriptions[].Endpoint' --output text | grep -q "$QUEUE_ARN"; then
  aws sns subscribe --topic-arn "$TOPIC_ARN" --protocol sqs --notification-endpoint "$QUEUE_ARN" > /dev/null
fi

echo "  EventBridge bus $EVENT_BUS"
ok aws events create-event-bus --name "$EVENT_BUS"

echo "  CloudWatch Logs"
for FN in $FN_S1 $FN_S2 $FN_S3; do
  ok aws logs create-log-group --log-group-name "/aws/lambda/$FN"
  aws logs put-retention-policy --log-group-name "/aws/lambda/$FN" --retention-in-days 14 > /dev/null 2>&1 || true
done
echo "[3/7] done"
