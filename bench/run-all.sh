#!/usr/bin/env bash
# M1~M8(+M9)을 정해진 순서로 모두 잽니다. 쓰기가 있는 측정 사이마다 local:setup으로 상태를 되돌리고 서버를 다시 띄웁니다.
# 전체 약 1시간 30분 (M3 4가지가 대부분).
#
#   bash bench/run-all.sh             # 전부
#   bash bench/run-all.sh --skip-m3   # M3 제외 (약 20분)
#   bash bench/run-all.sh --only-m3   # M3만
#   M3_VARIANTS="pause 300;stop sparse" bash bench/run-all.sh --only-m3   # 고른 M3 변형만
#   STAGES="read sync m3" M3_VARIANTS="stop sparse" bash bench/run-all.sh  # 고른 단계만
#     단계: read(환경·M1·M6·M9) sync(M2·M5) cart(M7) reindex(M8) m4a m4b m3
#   BENCH_LABEL=baseline ...   # 결과 파일 이름을 브랜치 대신 지정
#
# macOS에서는 caffeinate로 실행 중 잠자기를 막습니다. 잠자기에 들어가면 M3 관찰 시간이 늘어나 결과가 틀어집니다.
#
# 결과: bench/results/<날짜>-<브랜치>.json, 서버 로그: bench/results/server-<브랜치>.log (커밋하지 않음)
set -euo pipefail
cd "$(dirname "$0")/.."

SKIP_M3=false
ONLY_M3=false
[ "${1:-}" = "--skip-m3" ] && SKIP_M3=true
[ "${1:-}" = "--only-m3" ] && ONLY_M3=true
M3_VARIANTS="${M3_VARIANTS:-stop 60;stop 300;pause 60;pause 300;stop sparse}"
STAGES="${STAGES:-read sync cart reindex m4a m4b m3}"
[ "$SKIP_M3" = true ] && STAGES="${STAGES//m3/}"
[ "$ONLY_M3" = true ] && STAGES="m3"
has_stage() { case " $STAGES " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }

if command -v caffeinate > /dev/null; then
  caffeinate -dims -w $$ &
fi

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
  # 초기 색인·서버 기동의 부하가 가라앉은 뒤 재도록 잠깐 기다립니다 (매번 같은 시간).
  sleep "${SETTLE_SEC:-30}"
}

if pgrep -f "tsx src/app.ts" > /dev/null; then
  echo "이미 실행 중인 API 서버가 있습니다. 끄고 다시 실행하세요 (이 스크립트가 서버를 직접 띄웁니다)." >&2
  exit 1
fi

if has_stage read; then
  fresh "환경 기록 · M1 · M6/M9 (읽기 전용)"
  npx tsx bench/env-info.ts
  npx tsx eval/validate-queries.ts > /dev/null || { echo "평가셋 검사 실패: npm run eval:validate" >&2; exit 1; }
  npx tsx bench/search-eval.ts
  npx tsx bench/like-eval.ts
  npx tsx bench/search-latency.ts
fi

if has_stage sync; then
  fresh "M2 · M5"
  npx tsx bench/sync-scenarios.ts
fi

if has_stage cart; then
  fresh "M7"
  npx tsx bench/cart-eval.ts
fi

if has_stage reindex; then
  fresh "M8"
  npx tsx bench/reindex-eval.ts
fi

if has_stage m4a; then
  fresh "M4 방법 A"
  npx tsx bench/fault-redis.ts --method a --after 360
fi

if has_stage m4b; then
  fresh "M4 방법 B"
  npx tsx bench/fault-redis.ts --method b
fi

if has_stage m3; then
  IFS=';' read -ra variants <<< "$M3_VARIANTS"
  for variant in "${variants[@]}"; do
    read -r mode second <<< "$variant"
    if [ "$second" = "sparse" ]; then
      fresh "M3 $mode 30초 간격"
      npx tsx bench/fault-es.ts --mode "$mode" --pattern sparse
    else
      fresh "M3 $mode ${second}초 몰림"
      npx tsx bench/fault-es.ts --mode "$mode" --down "$second"
    fi
  done
fi

stop_server
RESULT="bench/results/$(TZ=Asia/Seoul date +%F)-${LABEL}.json"
if [ "$LABEL" = "baseline" ]; then
  npx tsx bench/report.ts
elif ls bench/results/*-baseline.json > /dev/null 2>&1; then
  npx tsx bench/report.ts --after "$RESULT"
fi
echo "완료: $RESULT"
