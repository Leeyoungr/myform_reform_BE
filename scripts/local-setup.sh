#!/usr/bin/env bash
# 로컬 측정 환경을 항상 같은 상태로 만듭니다. 측정 전에 매번 실행해도 됩니다.
#
#   npm run local:setup
#
# 1) 인프라 기동  2) 마이그레이션  3) Prisma Client·tsoa 라우트 생성
# 4) Redis 비우기  5) 시드(DB 전체를 비우고 다시)  6) 검색 인덱스 재생성  7) 초기 색인  8) DB·ES 문서 수 비교
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f .env ]; then
  echo ".env가 없습니다. cp .env.example .env 후 다시 실행하세요." >&2
  exit 1
fi

env_value() { grep -E "^$1=" .env | tail -1 | cut -d= -f2-; }
COMPOSE=(docker compose -f docker-compose.local.yml)
step() { printf '\n▶ %s\n' "$1"; }

step "인프라 기동"
"${COMPOSE[@]}" up -d --build --wait

step "마이그레이션"
bash scripts/db-migrate.sh

step "Prisma Client·tsoa 라우트 생성"
PRISMA_HIDE_UPDATE_MESSAGE=1 npx prisma generate > /dev/null
npx tsoa spec-and-routes

step "Redis 비우기 (큐 작업·토큰 블랙리스트)"
"${COMPOSE[@]}" exec -T redis sh -c 'redis-cli -a "$REDIS_PASSWORD" --no-auth-warning FLUSHALL'

step "시드"
npx tsx scripts/seed.ts

step "검색 인덱스"
npx tsx scripts/es-create-index.ts --recreate

step "초기 색인"
npx tsx scripts/es-sync.ts

step "DB·ES 문서 수 비교"
db_count="$("${COMPOSE[@]}" exec -T postgres sh -c \
  'psql -X -tA -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT (SELECT count(*) FROM item) + (SELECT count(*) FROM reform_proposal) + (SELECT count(*) FROM reform_request)"')"
es_count="$(curl -sS --cacert certs/ca/ca.crt -u "elastic:$(env_value ELASTIC_PASSWORD)" \
  "https://localhost:9200/search_integration/_count" | sed -E 's/.*"count":([0-9]+).*/\1/')"
echo "DB ${db_count}건 / ES ${es_count}건"
if [ "$db_count" != "$es_count" ]; then
  echo "❌ 문서 수가 다릅니다. es:sync 로그를 확인하세요." >&2
  exit 1
fi

cat <<'EOF'

✅ 로컬 환경 준비 완료
   서버:   npx tsx src/app.ts   (http://localhost:3001/docs)
   토큰:   npm run token
   검색:   curl "http://localhost:3001/myform_reform/api/v1/search?type=ITEM&query=%EC%9C%A0%EB%8B%88%ED%8F%BC"
EOF
