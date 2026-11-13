# 측정 스크립트

개선 전·후를 같은 데이터·같은 환경에서 재는 스크립트입니다. 지표 정의는 개선 작업 가이드의 '측정 항목 상세'(M1~M9)를 따릅니다.

## 공통 준비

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

- `eval/queries.json`의 검색어 40개를 검색 API로 보내고 상위 10개를 정답과 비교합니다.
- 지표: Recall@10, MRR@10, Precision@10, 0건 비율. 전체, 유형별, 검증용·사전작업용(복합어·동의어 유형)으로 나눠 냅니다.
- 비교군은 같은 검색어를 `title ILIKE '%검색어%' OR content ILIKE '%검색어%'`로 찾아 최신순으로 자른 결과입니다.
- 검색어별 상위 10개 문서와 정답 여부까지 결과 파일에 남기므로, 4-1 실패 분석에 그대로 씁니다.
