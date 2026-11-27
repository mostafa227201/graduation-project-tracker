#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/_lib.sh"
require_floci
echo "=== [1/7] Secrets Manager: $SECRET_ID ==="

ENV_FILE="backend/.env"
[ -f "$ENV_FILE" ] || { echo "backend/.env is missing. Copy backend/.env.example to backend/.env and fill it in."; exit 1; }

mkdir -p infra/.tmp
TMP="infra/.tmp/secret.json"
trap 'rm -f "$TMP"' EXIT
node -e '
  const fs = require("fs");
  const text = fs.readFileSync(process.argv[1], "utf8");
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["\x27]|["\x27]$/g, "");
  }
  const keys = ["DATABASE_URL", "JWT_SECRET", "TURNSTILE_SECRET_KEY", "GITHUB_TOKEN"];
  const secret = {};
  for (const k of keys) secret[k] = env[k] || "";
  const missing = ["DATABASE_URL", "JWT_SECRET", "TURNSTILE_SECRET_KEY"].filter((k) => !secret[k]);
  if (missing.length) { console.error("Missing in backend/.env: " + missing.join(", ")); process.exit(1); }
  if (secret.JWT_SECRET.length < 32) { console.error("JWT_SECRET must be at least 32 characters."); process.exit(1); }
  fs.writeFileSync(process.argv[2], JSON.stringify(secret), { mode: 0o600 });
  console.log("  keys: " + keys.map((k) => k + (secret[k] ? "" : " (empty)")).join(", "));
' "$ENV_FILE" "$TMP"

if aws secretsmanager describe-secret --secret-id "$SECRET_ID" > /dev/null 2>&1; then
  aws secretsmanager put-secret-value --secret-id "$SECRET_ID" --secret-string "file://$TMP" > /dev/null
  echo "  updated (new version)"
else
  aws secretsmanager create-secret --name "$SECRET_ID" \
    --description "Graduation Project Tracker: database URL, JWT secret, Turnstile and GitHub keys" \
    --secret-string "file://$TMP" > /dev/null
  echo "  created"
fi
echo "[1/7] done"
