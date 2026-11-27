#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/_lib.sh"
QUEUE_URL=$(aws sqs get-queue-url --queue-name "$INBOX_QUEUE" --query QueueUrl --output text)
for _ in 1 2 3; do
  OUT=$(aws sqs receive-message --queue-url "$QUEUE_URL" --max-number-of-messages 10 --wait-time-seconds 1 --output json)
  [ -z "$OUT" ] && break
  echo "$OUT" | node -e '
    let s = ""; process.stdin.on("data", (d) => s += d).on("end", () => {
      for (const m of JSON.parse(s).Messages || []) {
        const body = JSON.parse(m.Body); const msg = JSON.parse(body.Message || "{}");
        console.log(`${msg.sentAt}  ${msg.eventType.padEnd(19)} to ${msg.audience.padEnd(10)} project ${msg.projectId}  ${body.Subject || ""}`);
        console.log(m.ReceiptHandle);
      }
    });' | while read -r LINE; do
      read -r HANDLE; echo "  $LINE"
      aws sqs delete-message --queue-url "$QUEUE_URL" --receipt-handle "$HANDLE"
    done
done
