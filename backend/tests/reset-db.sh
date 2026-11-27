#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../db"
PSQL=${TEST_PSQL:-docker exec -i gpt-test-db psql}
P="$PSQL -U postgres -v ON_ERROR_STOP=1 -q"
$P -c "drop database if exists gpt" > /dev/null
$P -c "drop role if exists app_user" > /dev/null
$P -c "create database gpt" > /dev/null
$P -d gpt < 001_schema.sql > /dev/null
sed "s/CHANGE-ME/test-only-password/" 002_app_role.sql | $P -d gpt > /dev/null
for FILE in 0[0-9][0-9]_*.sql; do
  case $FILE in 001_*|002_*) ;; *) $P -d gpt < "$FILE" > /dev/null 2>&1 ;; esac
done
