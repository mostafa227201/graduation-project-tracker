#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -z "${TEST_PSQL:-}" ]; then
  if ! docker ps --format '{{.Names}}' | grep -qx gpt-test-db; then
    echo "Starting a test Postgres (container gpt-test-db)..."
    docker run -d --rm --name gpt-test-db -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine > /dev/null
    until docker exec gpt-test-db pg_isready -U postgres > /dev/null 2>&1; do sleep 1; done
    sleep 2
  fi
  export TEST_PSQL="docker exec -i gpt-test-db psql"
fi

STATUS=0
for SUITE in s1 s2 s3; do
  echo "=== $SUITE ==="
  bash tests/reset-db.sh
  node "tests/$SUITE.test.js" | grep -E "^(FAIL|    |[0-9]+ passed)" || STATUS=1
done
echo
[ "$STATUS" = "0" ] && echo "All suites passed." || echo "Some tests failed (see FAIL lines above)."
echo "Stop the test database with:  docker stop gpt-test-db"
exit $STATUS
