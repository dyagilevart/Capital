#!/usr/bin/env bash
set -euo pipefail
export PGPASSWORD=postgres
exists=$(psql -h 127.0.0.1 -U postgres -d postgres -tc "SELECT 1 FROM pg_database WHERE datname='family_capital_e2e'" | tr -d '[:space:]')
if [ "$exists" != "1" ]; then
  psql -h 127.0.0.1 -U postgres -d postgres -c "CREATE DATABASE family_capital_e2e"
fi
psql -h 127.0.0.1 -U postgres -d family_capital_e2e -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/family_capital_e2e" pnpm --filter @family-capital/api exec prisma migrate deploy
