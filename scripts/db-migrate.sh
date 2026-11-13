#!/usr/bin/env bash
# db/migrations/*.sql을 파일 이름 순서대로, 아직 적용하지 않은 것만 실행합니다.
# 적용 기록은 meta.schema_migrations에 남깁니다. public 스키마 밖에 두어서
# `prisma db pull`이 이 표를 schema.prisma에 끌어오지 않습니다.
#
#   npm run db:migrate           # 대기 중인 마이그레이션 적용
#   npm run db:migrate -- --reset  # public·meta 스키마를 지우고 처음부터 다시 적용 (로컬 데이터 삭제)
set -euo pipefail
cd "$(dirname "$0")/.."

COMPOSE=(docker compose -f docker-compose.local.yml)

# 컨테이너 안의 POSTGRES_USER·POSTGRES_DB를 써서 .env를 셸에서 파싱하지 않습니다.
psql_local() {
  "${COMPOSE[@]}" exec -T -e PGOPTIONS='-c client_min_messages=warning' postgres sh -c \
    'exec psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"' psql "$@"
}

if [ "${1:-}" = "--reset" ]; then
  echo "⚠️  로컬 DB의 public·meta 스키마를 지웁니다."
  psql_local -c 'DROP SCHEMA IF EXISTS meta CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;'
fi

psql_local -c 'CREATE SCHEMA IF NOT EXISTS meta;
  CREATE TABLE IF NOT EXISTS meta.schema_migrations (
    filename   text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  );'

applied_count=0
for file in db/migrations/*.sql; do
  name="$(basename "$file")"
  done_already="$(psql_local -tA -c "SELECT 1 FROM meta.schema_migrations WHERE filename = '${name}'")"
  if [ "$done_already" = "1" ]; then
    continue
  fi
  echo "▶ apply ${name}"
  # 파일 하나와 적용 기록을 한 트랜잭션으로 실행해, 중간에 실패하면 기록도 남지 않습니다.
  {
    cat "$file"
    printf "\nINSERT INTO meta.schema_migrations (filename) VALUES ('%s');\n" "$name"
  } | psql_local --single-transaction -f -
  applied_count=$((applied_count + 1))
done

echo "✅ migrations up to date (${applied_count} applied)"
