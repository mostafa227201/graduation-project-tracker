#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/_lib.sh"
case "${1:-s1}" in s1) FN=$FN_S1 ;; s2) FN=$FN_S2 ;; s3) FN=$FN_S3 ;; *) echo "Use s1, s2 or s3"; exit 1 ;; esac
aws logs filter-log-events --log-group-name "/aws/lambda/$FN" ${2:+--filter-pattern "\"$2\""} \
  --start-time $(( ($(date +%s) - 3600) * 1000 )) --query 'events[-40:].message' --output text | tr '\t' '\n'
