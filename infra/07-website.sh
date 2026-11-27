#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/_lib.sh"
require_floci
echo "=== [7/7] Website on S3: $WEB_BUCKET ==="
[ -f infra/.api-url ] || { echo "Run infra/05-api.sh first."; exit 1; }
API_URL=$(cat infra/.api-url)
sed -i "s#^const FLOCI_API = .*#const FLOCI_API = '$API_URL';#" frontend/js/config.js
grep -n "^const FLOCI_API" frontend/js/config.js | sed 's/^/  /'

aws s3 sync frontend "s3://$WEB_BUCKET" --delete \
  --exclude "package.json" --exclude "vercel.json" --exclude "node_modules/*" --exclude "css/*" --exclude "js/*" > /dev/null
aws s3 sync frontend/css "s3://$WEB_BUCKET/css" --delete --content-type text/css > /dev/null
aws s3 sync frontend/js "s3://$WEB_BUCKET/js" --delete --content-type text/javascript > /dev/null
aws s3 ls "s3://$WEB_BUCKET" --recursive | sed 's/^/  /'
echo "  Website: $WEB_ORIGIN/$WEB_BUCKET/index.html"
echo "[7/7] done"
