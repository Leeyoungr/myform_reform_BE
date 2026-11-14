/**
 * 측정 결과를 기록표(bench/RESULTS.md)로 정리합니다.
 *
 *   npm run bench:report                                  # 가장 최근 *-baseline.json을 '변경 전'으로
 *   npm run bench:report -- --after bench/results/<날짜>-<브랜치>.json
 *   npm run bench:report -- --before <파일> --after <파일> --mid <파일>   # --mid: M1 '3단계 후' 열
 */
import { readdirSync, readFileSync, writeFileSync } from 'fs';
import { parseArgs } from 'util';

type R = Record<string, any> | null;

const load = (path?: string): R => (path ? JSON.parse(readFileSync(path, 'utf8')) : null);

function latest(suffix: string): string | undefined {
  return readdirSync('bench/results')
    .filter((f) => f.endsWith(suffix))
    .sort()
    .map((f) => `bench/results/${f}`)
    .pop();
}

const pct = (v: number | null | undefined) => (v === null || v === undefined ? '' : `${Math.round(v * 1000) / 10}%`);
const num = (v: number | null | undefined, d = 3) => (v === null || v === undefined ? '' : String(Number(v.toFixed(d))));
const ms = (v: number | null | undefined) => (v === null || v === undefined ? '' : `${num(v, 1)}ms`);
const sec = (v: number | null | undefined) => (v === null || v === undefined ? '' : `${num(v, 1)}초`);

function m3(r: R, key: string) {
  return r?.[key];
}

function rows(r: R) {
  if (!r) return {} as Record<string, string>;
  const s60 = m3(r, 'M3_stop_60s');
  const s300 = m3(r, 'M3_stop_300s');
  const m3runs = Object.keys(r).filter((k) => k.startsWith('M3_')).map((k) => r[k]);
  const minSuccess = m3runs.length ? Math.min(...m3runs.map((x) => x.writes.successRate)) : undefined;
  const allSec = (x: any) => (x ? (x.allReflectedAfterSec === null ? `전부 반영 안 됨 (${x.watchSec / 60}분 관찰)` : sec(x.allReflectedAfterSec)) : '');
  return {
    'M1 Recall@10 (전체)': num(r.M1?.overall.recall10),
    'M1 MRR (전체)': num(r.M1?.overall.mrr10),
    'M1 Precision@10 (전체)': num(r.M1?.overall.precision10),
    'M1 0건 검색어 비율': pct(r.M1?.overall.zeroRate),
    'M1 LIKE 검색 Recall@10 (비교군)': num(r.M1_LIKE?.overall.recall10),
    'M2 반영된 쓰기 시나리오 (/7)': r.M2 ? `${r.M2.reflected} / 7` : '',
    'M3 ES 중단 중 쓰기 API 성공률': pct(minSuccess),
    'M3 복구 후 자동 반영률 (1분 중단)': s60 ? `${pct(s60.autoReflectRate)} (${s60.autoReflected}/${s60.appliedInDb})` : '',
    'M3 복구 후 자동 반영률 (5분 중단)': s300 ? `${pct(s300.autoReflectRate)} (${s300.autoReflected}/${s300.appliedInDb})` : '',
    'M3 전부 반영되기까지 걸린 시간': [s60 && `1분: ${allSec(s60)}`, s300 && `5분: ${allSec(s300)}`].filter(Boolean).join(' / '),
    'M3 최종 DB·ES 불일치 건수': [s60 && `1분: ${s60.finalDbEsMismatch.total}`, s300 && `5분: ${s300.finalDbEsMismatch.total}`].filter(Boolean).join(' / '),
    'M3 띄엄띄엄 쓰기 자동 반영률 (5분 중단, 30초마다 1건)': r.M3_stop_300s_sparse
      ? `${pct(r.M3_stop_300s_sparse.autoReflectRate)} (${r.M3_stop_300s_sparse.autoReflected}/${r.M3_stop_300s_sparse.appliedInDb})`
      : '',
    'M4 에러 응답인데 DB에 저장된 건수 (/20)': r.M4_A ? `${r.M4_A.errorButSavedInDb} / ${r.M4_A.requests}` : '',
    'M4 대사 후 ES 미반영 건수': r.M4_A ? `${r.M4_A.esNotReflectedAfterWait} (${r.M4_A.waitAfterRestoreSec}초 후)` : '',
    'M5 저장→검색 반영 p50 / p95': r.M5 ? `${ms(r.M5.afterResponse.p50)} / ${ms(r.M5.afterResponse.p95)}` : '',
    'M6 검색 p50 / p95 / 에러율': r.M6 ? `${ms(r.M6.median.p50)} / ${ms(r.M6.median.p95)} / ${pct(r.M6.median.errorRate)}` : '',
    'M7 동시 담기 50회 에러 수': r.M7 ? String(r.M7.concurrency.errors) : '',
    'M7 장바구니 행 수 / 최종 수량': r.M7 ? `${r.M7.concurrency.cartRows} / ${r.M7.concurrency.finalQuantity}` : '',
    'M7 다른 상품 옵션 거절 여부': r.M7 ? (r.M7.otherItemOptionRejected ? '거절' : '통과 (거절 안 됨)') : '',
    'M8 전환 중 검색 에러 수 / 재색인 시간': r.M8 ? `${r.M8.searchErrors} / ${sec(r.M8.reindexSec)}` : '',
    'M9 힙 최대 사용률 / 브레이커 작동': r.M9 ? `${r.M9.heapUsedPercentMax}% / ${r.M9.breakersTripped}회` : ''
  } as Record<string, string>;
}

function measuredDate(r: R) {
  return r?.meta?.date ?? '';
}

function main() {
  const { values } = parseArgs({ options: { before: { type: 'string' }, mid: { type: 'string' }, after: { type: 'string' } } });
  const beforePath = values.before ?? latest('-baseline.json');
  const before = load(beforePath);
  const mid = load(values.mid);
  const after = load(values.after);
  if (!before) throw new Error('변경 전 결과 파일이 없습니다 (bench/results/*-baseline.json).');

  const b = rows(before);
  const a = rows(after);
  const out: string[] = [];
  out.push('# 측정 결과', '');
  out.push('`npm run bench:report`로 만든 파일입니다. 직접 고치지 말고 결과 JSON에서 다시 만드세요.', '');
  out.push(`- 변경 전: \`${beforePath}\` (커밋 ${before.meta?.commit})`);
  if (after) out.push(`- 변경 후: \`${values.after}\` (커밋 ${after.meta?.commit})`);
  out.push('- 조건: 로컬 Docker 단일 머신, 시드 데이터(난수 시드 고정). 포트폴리오에 수치를 쓸 때 이 조건을 함께 밝힙니다.', '');

  // 측정 환경
  const env = before.env;
  if (env) {
    out.push('## 측정 환경', '', '| 항목 | 값 |', '| --- | --- |');
    out.push(`| CPU · 메모리 · OS | ${env.machine.cpu} ${env.machine.cores}코어 · ${env.machine.memoryGB}GB · ${env.machine.os} |`);
    out.push(`| Docker 자원 한도 | Docker ${env.docker.version}, CPU ${env.docker.cpus} · 메모리 ${env.docker.memoryGB}GB, ES 컨테이너 ${Math.round((env.docker.containerLimits['myform-es'].memoryBytes ?? 0) / 1024 / 1024)}MB. 측정과 무관한 실행 중 컨테이너 ${env.docker.otherRunningContainers}개 |`);
    out.push(`| Elasticsearch · PostgreSQL · Redis · Node 버전 | ${env.versions.elasticsearch} · ${env.versions.postgres} · ${env.versions.redis} · ${env.versions.node} |`);
    out.push(`| ES 힙 | ${env.esHeapMaxMB}MB |`);
    out.push(`| 데이터 건수 (상품 / 요청서 / 제안서) | ${env.data.items} / ${env.data.requests} / ${env.data.proposals} (리폼러 ${env.data.reformers}, 사용자 ${env.data.users}) |`);
    out.push(`| 평가셋 검색어 수 | ${env.evalQueries} |`, '');
  }

  // 기록표
  out.push('## 기록표', '', '| 지표 | 세부 항목 | 변경 전 | 변경 후 | 측정일 |', '| --- | --- | --- | --- | --- |');
  for (const key of Object.keys(b)) {
    const [metric, ...rest] = key.split(' ');
    out.push(`| ${metric} | ${rest.join(' ')} | ${b[key]} | ${a[key] ?? ''} | ${[measuredDate(before), measuredDate(after)].filter(Boolean).join(' / ')} |`);
  }
  out.push('');

  // M1 유형별
  const cats = ['고유명사', '조사·어미', '복합어·띄어쓰기', '동의어·은어', '오타'];
  const r10 = (r: R, cat: string) => num(r?.M1?.byCategory?.[cat]?.recall10);
  out.push('## M1 검색어 유형별 Recall@10', '', '| 유형 | 변경 전 | 3단계 후 | 4단계 후 | LIKE 비교군 |', '| --- | --- | --- | --- | --- |');
  for (const c of cats) out.push(`| ${c} | ${r10(before, c)} | ${r10(mid, c)} | ${r10(after, c)} | ${num(before.M1_LIKE?.byCategory?.[c]?.recall10)} |`);
  const h = (r: R, k: string) => num(r?.M1?.holdout?.[k]?.recall10);
  out.push(`| (복합어·동의어 중 검증용) | ${h(before, '검증용')} | ${h(mid, '검증용')} | ${h(after, '검증용')} | ${num(before.M1_LIKE?.holdout?.검증용?.recall10)} |`);
  out.push(`| (복합어·동의어 중 사전작업용) | ${h(before, '사전작업용')} | ${h(mid, '사전작업용')} | ${h(after, '사전작업용')} | ${num(before.M1_LIKE?.holdout?.사전작업용?.recall10)} |`, '');

  // 세부: M2
  if (before.M2) {
    out.push('## M2 쓰기 시나리오별 반영 (변경 전)', '', '| 시나리오 | API | 반영 |', '| --- | --- | --- |');
    for (const s of before.M2.scenarios) out.push(`| ${s.scenario} | \`${s.endpoint}\` ${s.api.status} | ${s.reflected ? `반영 (${s.waitedMs}ms)` : '10초 안에 반영 안 됨'} |`);
    out.push('');
  }

  // 세부: M3
  const m3order = (k: string) => {
    const x = before[k];
    return `${x.pattern === 'sparse' ? 1 : 0}${x.mode === 'stop' ? 0 : 1}${String(x.downSec).padStart(4, '0')}`;
  };
  const m3keys = Object.keys(before).filter((k) => k.startsWith('M3_')).sort((a, b) => m3order(a).localeCompare(m3order(b)));
  if (m3keys.length) {
    out.push('## M3 장애 방식별 (변경 전)', '', '| 방식 | 중단 | 쓰기 | 쓰기 성공률 | 자동 반영 (등록 / 수정 / 삭제) | 전부 반영 | 최종 불일치 (ES 누락 / 제목 다름 / DB에 없음) |', '| --- | --- | --- | --- | --- | --- | --- |');
    for (const k of m3keys) {
      const x = before[k];
      const kinds = ['요청서 등록', '상품 수정', '요청서 삭제']
        .map((kind) => (x.writes.byKind[kind] ? `${x.reflectedByKind[kind] ?? 0}/${x.writes.byKind[kind].total}` : '-'))
        .join(' / ');
      const writesDesc = x.pattern === 'sparse' ? `${x.everySec}초마다 1건 (${x.writes.total}건)` : `${x.writes.total}건 한꺼번에`;
      const f = x.finalDbEsMismatch;
      out.push(`| ${x.mode === 'stop' ? 'docker stop (연결 거부)' : 'docker pause (응답 없음)'} | ${x.downSec / 60}분 | ${writesDesc} | ${pct(x.writes.successRate)} | ${pct(x.autoReflectRate)} (${kinds}) | ${x.allReflectedAfterSec === null ? '안 됨' : sec(x.allReflectedAfterSec)} | ${f.total} (${f.missingInEs} / ${f.titleMismatch} / ${f.orphanInEs}) |`);
    }
    out.push('');
  }

  // 세부: M4
  if (before.M4_A || before.M4_B) {
    out.push('## M4 큐 등록 실패 (변경 전)', '');
    if (before.M4_A) {
      const x = before.M4_A;
      out.push(`- 방법 A (maxmemory로 쓰기만 거부): 요청서 ${x.requests}건 응답 ${JSON.stringify(x.statusCounts)}, DB 저장 ${x.savedInDb}건, 에러 응답인데 DB 저장 ${x.errorButSavedInDb}건, ES 반영 ${x.esReflectedImmediately}건 → ${x.waitAfterRestoreSec}초 후 미반영 ${x.esNotReflectedAfterWait}건`);
      if (x.sampleError) out.push(`  - 에러 응답 예: \`${String(x.sampleError).slice(0, 160)}\``);
    }
    if (before.M4_B) {
      const x = before.M4_B;
      const fmt = (calls: any[]) => calls.map((c) => c.status || c.error).join(', ');
      out.push(`- 방법 B (Redis 중지): 인증 필요 API ${fmt(x.authRequiredApi)} / 인증 불필요 API(검색) ${fmt(x.publicApi)}. 중지 중 DB 저장 ${x.savedInDbDuringOutage}건, Redis 복구 후 ${x.savedInDbAfterRecovery}건 (클라이언트는 타임아웃을 받은 요청)`);
    }
    out.push('');
  }

  // 세부: M7
  if (before.M7) {
    const c = before.M7.concurrency;
    out.push('## M7 장바구니 (변경 전)', '', `- 동시 담기 ${c.requests}회: 응답 ${JSON.stringify(c.status)}, 장바구니 행 ${c.cartRows}, 최종 수량 ${c.finalQuantity}`, '', '| 경우 | 기대 | 응답 | 장바구니 | 결과 |', '| --- | --- | --- | --- | --- |');
    for (const v of before.M7.validation) out.push(`| ${v.case} | ${v.shouldReject ? '거절' : '담김'} | ${v.status} | ${v.addedToCart ? '들어감' : '안 들어감'} | ${v.pass ? '기대대로' : '기대와 다름'} |`);
    out.push('');
  }

  // 세부: M5·M6
  if (before.M5) {
    const x = before.M5;
    out.push('## M5·M6 (변경 전)', '', `- M5 요청서 ${x.count}건: API 응답 후 → 검색 반영 p50 ${ms(x.afterResponse.p50)} / p95 ${ms(x.afterResponse.p95)}, 요청 시작 → 검색 반영 p50 ${ms(x.fromRequest.p50)} / p95 ${ms(x.fromRequest.p95)}, BullMQ 등록 → 완료 p50 ${ms(x.job.enqueueToFinish.p50)} / p95 ${ms(x.job.enqueueToFinish.p95)} (폴링 ${x.pollIntervalMs}ms)`);
  }
  if (before.M6) {
    out.push(`- M6 ${before.M6.config.runs}회: ${before.M6.runs.map((r: any) => `p50 ${r.p50} / p95 ${r.p95}ms, ${r.rps} req/s`).join(' · ')}`, '');
  }

  writeFileSync('bench/RESULTS.md', out.join('\n') + '\n');
  console.log('bench/RESULTS.md를 만들었습니다.');
}

main();
