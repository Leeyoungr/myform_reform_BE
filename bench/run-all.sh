#!/usr/bin/env bash
# M1~M7(+M9)을 정해진 순서로 모두 잽니다. 쓰기가 있는 측정 사이마다 local:setup으로 상태를 되돌리고 서버를 다시 띄웁니다.
# 전체 약 1시간 30분 (M3 4가지가 대부분).
#
#   bash bench/run-all.sh             # 전부
#   bash bench/run-all.sh --skip-m3   # M3 제외 (약 20분)
#
# 결과: bench/results/<날짜>-<브랜치>.json, 서버 로그: bench/results/server-<브랜치>.log (커밋하지 않음)
set -euo pipefail
cd "$(dirname "$0")/.."

SKIP_M3=false
[ "${1:-}" = "--skip-m3" ] && SKIP_M3=true

LABEL="${BENCH_LABEL:-$(git rev-parse --abbrev-ref HEAD | tr '/' '-')}"
SERVER_LOG="bench/results/server-${LABEL}.log"
mkdir -p bench/results
SERVER_PID=""

stop_server() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  SERVER_PID=""
}
trap stop_server EXIT

start_server() {
  npx tsx src/app.ts >> "$SERVER_LOG" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 60); do
    curl -s -o /dev/null "http://localhost:${PORT:-3001}/docs/" && return 0
    sleep 1
  done
  echo "서버가 60초 안에 뜨지 않았습니다. $SERVER_LOG 를 확인하세요." >&2
  exit 1
}

fresh() {
  printf '\n━━━ %s ━━━\n' "$1"
  stop_server
  bash scripts/local-setup.sh > /dev/null
  start_server
}

if pgrep -f "tsx src/app.ts" > /dev/null; then
  echo "이미 실행 중인 API 서버가 있습니다. 끄고 다시 실행하세요 (이 스크립트가 서버를 직접 띄웁니다)." >&2
  exit 1
fi

fresh "환경 기록 · M1 · M6/M9 (읽기 전용)"
npx tsx bench/env-info.ts
npx tsx bench/search-eval.ts
npx tsx bench/like-eval.ts
npx tsx bench/search-latency.ts

fresh "M2 · M5"
npx tsx bench/sync-scenarios.ts

fresh "M7"
npx tsx bench/cart-eval.ts

fresh "M4 방법 A"
npx tsx bench/fault-redis.ts --method a --after 360

fresh "M4 방법 B"
npx tsx bench/fault-redis.ts --method b

if [ "$SKIP_M3" = false ]; then
  for variant in "stop 60" "stop 300" "pause 60" "pause 300"; do
    set -- $variant
    fresh "M3 $1 $2초"
    npx tsx bench/fault-es.ts --mode "$1" --down "$2"
  done
fi

stop_server
RESULT="bench/results/$(TZ=Asia/Seoul date +%F)-${LABEL}.json"
if [ "$LABEL" = "baseline" ]; then
  npx tsx bench/report.ts --before "$RESULT"
elif ls bench/results/*-baseline.json > /dev/null 2>&1; then
  npx tsx bench/report.ts --after "$RESULT"
fi
echo "완료: $RESULT"
