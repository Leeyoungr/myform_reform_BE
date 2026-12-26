# 측정 스크립트

개선 전·후를 같은 데이터·같은 환경에서 재는 스크립트입니다. 지표 정의는 개선 작업 가이드의 '측정 항목 상세'(M1~M9)를 따릅니다.

## 한 번에 모두 재기

```bash
npm run bench:all                # M1~M7(+M9), 약 1시간 30분. 서버는 스크립트가 직접 띄웁니다.
npm run bench:all -- --skip-m3   # M3 제외, 약 20분
M3_VARIANTS="pause 300;stop sparse" npm run bench:all -- --only-m3   # 고른 M3 변형만
STAGES="read sync m3" M3_VARIANTS="stop sparse" npm run bench:all      # 고른 단계만
```

순서: 환경 기록 → M1 → M6·M9 → M2·M5 → M7 → M4 A → M4 B → M3(몰림: stop·pause × 1분·5분, 30초 간격: stop) → 기록표(`bench/RESULTS.md`).

- 단계 이름: `read`(환경 기록·M1·M6·M9), `sync`(M2·M5), `cart`(M7), `m4a`, `m4b`, `m3`.
- 쓰기가 있는 측정 사이마다 `local:setup`으로 상태를 되돌리고 서버를 다시 띄운 뒤, 30초(`SETTLE_SEC`) 기다렸다가 잽니다.
- 변경 전 기준값은 `v0-original`의 `src/`에 이 측정 도구만 더한 상태에서 잽니다. `baseline` 브랜치에서 돌리거나, `src/`·`prisma/`가 `v0-original`과 같은 작업 트리에서 `BENCH_LABEL=baseline`으로 돌립니다(`git diff --quiet v0-original -- src prisma`로 확인).
- 응답 시간은 다른 부하에 민감합니다. 다른 프로젝트의 컨테이너를 끄고 재고, 변경 후에도 같은 조건으로 잽니다. 측정 시작 시점의 load average와 `docker ps`가 결과 파일의 `env.conditions`와 `RESULTS.md`의 '측정 조건'에 남습니다.

## 공통 준비 (스크립트를 하나씩 돌릴 때)

```bash
npm run local:setup      # DB·Redis·검색 인덱스를 시드 상태로 되돌림 (측정 전마다)
npx tsx src/app.ts       # API 서버. 측정하는 동안 계속 띄워 둡니다.
```

- 결과는 `bench/results/<날짜>-<브랜치>.json` 하나에 지표별 키로 쌓입니다. 같은 지표를 다시 재면 그 키만 덮어씁니다.
- 브랜치 대신 다른 이름을 쓰려면 `BENCH_LABEL=<이름>`을 붙입니다.
- 쓰기가 있는 측정(M2~M5, M7)은 데이터를 바꾸므로, 다음 측정 전에 `npm run local:setup`을 다시 돌립니다.

## M1 검색 품질

```bash
npm run bench:m1         # search-eval.ts(검색 API) → like-eval.ts(ILIKE 비교군)
```

- `eval/queries.json`(v2)의 검색어 40개를 검색 API로 보내고 상위 10개를 정답과 비교합니다. 정답 원칙과 규칙은 [`eval/README.md`](../eval/README.md)에 있습니다.
- 지표: Recall@10, MRR@10, Precision@10, NDCG@10, 0건 비율. **Recall@10 = 상위 10개 안의 정답 수 ÷ min(정답 수, 10)**
- 정답은 사용자 의도 기준이라 다른 표기로 쓴 글도 들어 있습니다. 그래서 검색어 표기를 그대로 쓴 정답(literal)과 나머지(표기 차이)의 Recall@10을 따로도 냅니다.
- 유형별 점수(`score`): 비동의어 유형은 literal 정답 기준, 동의어·은어 유형은 전체 정답 기준. 전체 점수·MRR·Precision@10은 전체 정답 기준입니다.
- 출력은 전체, 유형별, 검증용·비검증용(복합어·동의어 유형), literal·표기 차이별로 나뉩니다.
- 비교군은 같은 검색어를 `title ILIKE '%검색어%' OR content ILIKE '%검색어%'`로 찾아 최신순으로 자른 결과입니다.
- 검색어별 상위 10개 문서와 정답 여부까지 결과 파일에 남기므로, 4-1 실패 분석에 그대로 씁니다.

## M2 색인 반영 범위, M5 색인 반영 지연

```bash
npm run bench:sync                    # M2 → M5(요청서 100건)
npm run bench:sync -- --only m2
npm run bench:sync -- --only m5 --count 100
```

- **M2**: 쓰기 7가지(상품 등록·수정, 제안서 등록·수정, 요청서 등록·수정·삭제)를 API로 실행합니다. 최대 10초 동안 ES 문서(`타입_ID`)를 확인해, 등록·수정은 최신 제목이 보이면, 삭제는 문서가 없으면 반영으로 봅니다. 수정·삭제 대상은 이 스크립트가 방금 등록한 글이라 시드 데이터는 바뀌지 않습니다.
- **M5**: 요청서를 한 건씩 등록하고 ES에 보일 때까지 20ms 간격으로 폴링합니다. 'API 응답 후 → 검색 반영'(저장 이후 비동기 구간)과 '요청 시작 → 검색 반영'을 p50·p95로 내고, BullMQ 작업의 등록→완료 시간도 함께 기록합니다. 폴링 간격만큼(최대 20ms) 오차가 있습니다.

## M3 ES 장애 복구

```bash
npm run bench:fault-es -- --mode stop  --down 60    # docker stop: 연결 거부
npm run bench:fault-es -- --mode stop  --down 300
npm run bench:fault-es -- --mode pause --down 60    # docker pause: 응답 없음(타임아웃)
npm run bench:fault-es -- --mode pause --down 300
npm run bench:fault-es -- --mode stop --pattern sparse   # 30초 간격 (아래)
# 옵션: --watch 900 (복구 후 관찰, 초), --interval 30 (확인 간격, 초)
```

부하 패턴은 두 가지입니다. 위 네 줄은 **몰림**(쓰기 50건을 한꺼번에), 마지막 줄은 **30초 간격**입니다.

1. ES가 정상일 때 삭제 대상 요청서 10건을 등록해 색인되게 둡니다.
2. ES를 멈추고 쓰기 50건(요청서 등록 30, 상품 수정 10, 요청서 삭제 10)을 보냅니다.
3. `--down`초 뒤 ES를 되살리고, `--watch`초 동안 `--interval`초마다 50건의 반영 여부를 확인합니다. 전부 반영되면 일찍 끝냅니다.
4. 마지막에 DB와 ES 전체를 비교합니다 (ES에 없는 행, 제목이 다른 문서, DB에 없는 ES 문서).

지표: 장애 중 쓰기 API 성공률, 색인 작업이 등록되지 않은 쓰기 수, 등록된 작업의 복구 후 반영률, 전부 반영되기까지 걸린 시간, 최종 불일치 건수. 결과 키는 `M3_<mode>_<down>s`입니다. 변형마다 `npm run local:setup`을 다시 돌리세요.

쓰기를 다 보낸 직후에 큐를 읽어, 쓰기마다 색인 작업이 등록됐는지 확인합니다(`enqueue`). 등록되지 않은 쓰기는 연결되지 않은 경로(M2의 문제)라 재시도·복구와 무관하게 반영될 수 없으므로, 반영률은 등록된 작업 기준으로 따로 냅니다.

**30초 간격 (`--pattern sparse`)**

```bash
npm run bench:fault-es -- --mode stop --pattern sparse
# 요청서 10건을 30초마다 1건씩 등록하고, 마지막 쓰기 뒤 1분 더 멈춰 둡니다 (중단 330초).
# 옵션: --count 10, --every 30, --tail 60
```

변경 전 측정에서 50건을 한꺼번에 보내면, 요청서 등록 30건이 1분·5분 장애 모두에서 복구 후 반영됐습니다. 재시도 설계 덕분이 아닙니다.

- 워커 동시성이 1이고, 작업 시도 한 번마다 ES 클라이언트(`@elastic/transport` 9.3)가 연결 실패를 내부에서 3번 더 재시도합니다. 대기 시간은 지수 백오프로 1~2초, 2~4초, 2~4초입니다.
- 그래서 시도 한 번이 실패하는 데 5~10초가 걸리고, 작업 30개의 첫 시도만 도는 데 4분쯤 걸립니다. 5분 장애로는 어느 작업도 BullMQ 재시도 3회를 다 쓰지 못합니다.
- 실제 트래픽처럼 쓰기가 띄엄띄엄 들어오면 대기열이 없어, 작업 하나가 30초 안팎이면 재시도를 다 쓰고 실패로 끝납니다. 30초 간격 방식은 이 재시도 창을 따로 잽니다. 결과 키는 `M3_<mode>_sparse`입니다.
- `docker pause`에서는 워커의 ES 요청이 실패하지 않고 멈춰 있다가 복구되면 이어서 처리됐습니다(재시도 0회). 앱의 ES 클라이언트에 요청 타임아웃이 없어서, 응답 없는 ES 앞에서 색인이 통째로 멈춥니다.

`npm run bench:all`은 macOS에서 `caffeinate`로 잠자기를 막습니다. 잠자기에 들어가면 관찰 시간이 늘어나 M3 결과가 틀어집니다.

## M4 큐 등록 실패 (이중 쓰기)

```bash
npm run bench:fault-redis -- --method a              # 권장. 한도 복구 후 360초 기다려 다시 확인
npm run bench:fault-redis -- --method a --after 360
npm run bench:fault-redis -- --method b              # 참고
```

- **방법 A**: 인증 미들웨어가 요청마다 Redis를 읽어서, Redis를 통째로 멈추면 DB 저장 전에 인증에서 막힙니다. 그래서 `maxmemory`를 현재 사용량의 90%로 잡아 쓰기만 거부시킵니다(`noeviction`에서 읽기는 통과). 요청서 20건의 응답 코드, DB 저장 건수, ES 반영 건수를 기록하고, 한도를 되돌린 뒤 대사 주기(5분)보다 긴 360초를 기다려 다시 확인합니다.
- **방법 B**: Redis 컨테이너를 멈추고 인증이 필요한 API(요청서 등록)와 필요 없는 API(검색)를 5번씩 보냅니다. 되살린 뒤 늦게 처리된 요청이 DB에 저장됐는지도 봅니다.

변경 전 코드의 시험 실행에서 본 것:

- 방법 A: 인증은 통과했고(GET /cart 200), 요청서 20건이 모두 에러로 응답했는데 DB에는 20건이 모두 저장됐습니다.
- 방법 B: 인증이 필요한 API는 에러 없이 멈춰 클라이언트 타임아웃(10초)이 났고, 검색은 정상이었습니다. node-redis가 연결이 끊긴 동안 명령을 쌓아 두기 때문입니다. Redis가 돌아오자 쌓인 요청이 처리되어, 클라이언트는 타임아웃을 받았는데 요청서 5건이 저장됐습니다.

## M6 검색 응답 시간, M9 ES 메모리

```bash
npm run bench:latency                  # 워밍업 30초 + 측정 60초, 가상 사용자 20명, 3회 → 중앙값
npm run bench:latency -- --runs 3 --vus 20
```

- k6(`bench/k6/search-load.js`)가 평가셋 검색어를 무작위로 검색합니다. 측정 구간(`phase=measure`)만 집계해 p50·p95·p99·에러율·초당 요청 수를 내고, 3회의 중앙값을 씁니다.
- 생각 시간 없이 계속 보내는 닫힌 부하입니다. 응답이 느려지면 처리량도 같이 줄어드므로 두 값을 함께 봅니다.
- 실행 중 10초마다 `_nodes/stats/jvm,breaker`를 모아 M9(힙 최대 사용률, GC 횟수·시간, 서킷 브레이커 작동 횟수)로 저장합니다. 원래 OOM 환경(한 호스트에 3노드)은 재현할 수 없으므로 '로컬 단일 노드에서 512MB가 충분했다'는 근거로만 씁니다.

## M7 장바구니 정합성

```bash
npm run bench:cart
```

- **동시성**: 같은 사용자·상품·옵션을 k6 가상 사용자 50명이 동시에 한 번씩 담습니다(`bench/k6/cart-concurrency.js`). 에러 응답 수, 장바구니 행 수(1이어야 함), 최종 수량(50이어야 함)을 DB에서 확인합니다.
- **옵션 검증**: 정상(대조군), 다른 상품 옵션 섞기, 그룹 누락, 그룹 중복 선택, 옵션 그룹이 없는 상품에 옵션 보내기를 차례로 보내, 거절(4xx)되는지와 장바구니에 들어갔는지를 봅니다.
- 시드의 `user01` 장바구니를 비우고 시작하고, 끝나면 다시 비웁니다.

## 환경 기록과 기록표

```bash
npm run bench:env                     # CPU·메모리·OS, Docker 한도, 버전, ES 힙, 데이터 건수, 측정 조건 → 결과 파일의 env
npm run bench:report                  # bench/results/*-baseline.json 전부로 bench/RESULTS.md 생성
npm run bench:report -- --after bench/results/<날짜>-<브랜치>.json [--mid <3단계 후 파일>]
```

결과 파일이 여러 개면 지표별로 가장 나중 파일의 값을 씁니다. 일부 지표만 다시 잰 경우(예: 평가셋을 바꿔 M1만 재측정) 예전 파일을 고치지 않고 새 파일을 더하면 됩니다. 기록표의 측정일은 지표마다 실제로 잰 날짜입니다.

측정과 무관한 컨테이너가 떠 있으면 `env.docker.otherRunningContainers`에 개수가 남습니다. 응답 시간(M5·M6)은 그런 부하에 민감하므로, 변경 전·후를 같은 조건에서 재세요.
