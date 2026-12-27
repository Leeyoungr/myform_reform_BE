/**
 * 측정 결과를 기록표(bench/RESULTS.md)로 정리합니다.
 *
 *   npm run bench:report                     # bench/results/*-baseline.json 전부를 '변경 전'으로
 *   npm run bench:report -- --after bench/results/<날짜>-<브랜치>.json
 *   npm run bench:report -- --before a.json,b.json --after c.json --mid d.json   # --mid: M1 '3단계 후' 열
 *
 * 파일을 여러 개 주면 지표별로 가장 나중 파일의 값을 씁니다 (일부 지표만 다시 잰 경우).
 * 측정일은 지표마다 실제로 잰 날짜를 적습니다.
 */
import { readdirSync, readFileSync, writeFileSync } from 'fs';
import { parseArgs } from 'util';

type R = Record<string, any> | null;

/** 여러 결과 파일을 지표별로 합칩니다. 뒤 파일이 앞 파일을 덮어씁니다. */
function load(paths?: string): R {
  if (!paths) return null;
  const files = paths.split(',').map((p) => p.trim()).filter(Boolean);
  const merged: Record<string, any> = { sources: files, envs: [] };
  for (const file of files) {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    if (data.env) merged.envs.push({ file, env: data.env });
    // 30초 간격 M3를 다시 쟀으면 예전 방식(sparse)의 결과는 버립니다.
    if (Object.keys(data).some((k) => /^M3_.*sparse/.test(k))) {
      for (const k of Object.keys(merged)) if (/^M3_.*sparse/.test(k)) delete merged[k];
    }
    for (const [k, v] of Object.entries<any>(data)) {
      if (k === 'meta') merged.meta = v;
      else merged[k] = { ...v, sourceFile: file };
    }
  }
  return merged;
}

function baselineFiles(): string | undefined {
  const files = readdirSync('bench/results').filter((f) => f.endsWith('-baseline.json')).sort();
  return files.length ? files.map((f) => `bench/results/${f}`).join(',') : undefined;
}

const pct = (v: number | null | undefined) => (v === null || v === undefined ? '' : `${Math.round(v * 1000) / 10}%`);
const num = (v: number | null | undefined, d = 3) => (v === null || v === undefined ? '' : String(Number(v.toFixed(d))));
const ms = (v: number | null | undefined) => (v === null || v === undefined ? '' : `${num(v, 1)}ms`);
const sec = (v: number | null | undefined) => (v === null || v === undefined ? '' : `${num(v, 1)}초`);
const kstDate = (iso?: string) => (iso ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date(iso)) : '');
const dates = (r: R, ...keys: string[]) => [...new Set(keys.map((k) => kstDate(r?.[k]?.measuredAt)).filter(Boolean))].sort().join(', ');

const BURST_KINDS = ['요청서 등록', '상품 수정', '요청서 삭제'];

/**
 * M3 결과에서 색인 작업 등록 여부를 구합니다.
 * 측정 때 큐를 직접 확인한 값(enqueue)이 있으면 그 값을, 없으면(이전 측정) M2에서 반영되지 않은 쓰기 경로를 등록되지 않은 것으로 봅니다.
 */
function enqueueOf(r: R, x: any) {
  if (!x) return null;
  if (x.enqueue) {
    return { enqueued: x.enqueue.enqueued, notEnqueued: x.enqueue.notEnqueued, reflected: x.enqueue.reflectedOfEnqueued, measured: true };
  }
  const connected = new Set<string>((r?.M2?.scenarios ?? []).filter((s: any) => s.reflected).map((s: any) => s.scenario));
  if (!r?.M2) return null;
  let enqueued = 0;
  let notEnqueued = 0;
  let reflected = 0;
  for (const kind of BURST_KINDS) {
    const total = x.writes.byKind[kind]?.total ?? 0;
    if (connected.has(kind)) {
      enqueued += total;
      reflected += x.reflectedByKind[kind] ?? 0;
    } else notEnqueued += total;
  }
  return { enqueued, notEnqueued, reflected, measured: false };
}

const sparseOf = (r: R) => (r ? Object.keys(r).filter((k) => /^M3_.*sparse/.test(k)).map((k) => r[k])[0] : undefined);
const sparseKey = (r: R) => (r ? Object.keys(r).find((k) => /^M3_.*sparse/.test(k)) : undefined);

interface Row {
  metric: string;
  item: string;
  value: (r: R) => string;
  keys: (r: R) => string[];
}

const ROWS: Row[] = [
  { metric: 'M1', item: 'Recall@10 (전체)', value: (r) => num(r?.M1?.overall.recall10), keys: () => ['M1'] },
  { metric: 'M1', item: 'MRR (전체)', value: (r) => num(r?.M1?.overall.mrr10), keys: () => ['M1'] },
  { metric: 'M1', item: 'Precision@10 (전체)', value: (r) => num(r?.M1?.overall.precision10), keys: () => ['M1'] },
  { metric: 'M1', item: '0건 검색어 비율', value: (r) => pct(r?.M1?.overall.zeroRate), keys: () => ['M1'] },
  { metric: 'M1', item: 'LIKE 검색 Recall@10 (비교군)', value: (r) => num(r?.M1_LIKE?.overall.recall10), keys: () => ['M1_LIKE'] },
  { metric: 'M2', item: '반영된 쓰기 시나리오 (/7)', value: (r) => (r?.M2 ? `${r.M2.reflected} / 7` : ''), keys: () => ['M2'] },
  {
    metric: 'M3',
    item: 'ES 중단 중 쓰기 API 성공률',
    value: (r) => {
      const runs = r ? Object.keys(r).filter((k) => k.startsWith('M3_')).map((k) => r[k]) : [];
      return runs.length ? pct(Math.min(...runs.map((x) => x.writes.successRate))) : '';
    },
    keys: (r) => (r ? Object.keys(r).filter((k) => k.startsWith('M3_')) : [])
  },
  {
    metric: 'M3',
    item: '색인 작업이 등록되지 않은 쓰기 (몰림, /50)',
    value: (r) => {
      const e = enqueueOf(r, r?.M3_stop_300s ?? r?.M3_stop_60s);
      return e ? `${e.notEnqueued} / ${e.enqueued + e.notEnqueued}${e.measured ? '' : ' ¹'}` : '';
    },
    keys: () => ['M3_stop_60s', 'M3_stop_300s']
  },
  ...[
    ['1분', '60s'],
    ['5분', '300s']
  ].map(
    ([label, k]): Row => ({
      metric: 'M3',
      item: `몰림: 등록된 작업의 복구 후 반영률 (${label} 중단)`,
      value: (r) =>
        ['stop', 'pause']
          .map((mode) => {
            const e = enqueueOf(r, r?.[`M3_${mode}_${k}`]);
            return e ? `${mode} ${pct(e.enqueued ? e.reflected / e.enqueued : null)} (${e.reflected}/${e.enqueued})` : '';
          })
          .filter(Boolean)
          .join(' · '),
      keys: () => [`M3_stop_${k}`, `M3_pause_${k}`]
    })
  ),
  {
    metric: 'M3',
    item: '30초 간격: 복구 후 반영 (/10)',
    value: (r) => {
      const x = sparseOf(r);
      return x ? `${x.autoReflected} / ${x.appliedInDb}` : '';
    },
    keys: (r) => [sparseKey(r) ?? '']
  },
  {
    metric: 'M3',
    item: '전부 반영되기까지 걸린 시간 (각 1회 측정, 30초마다 확인)',
    value: (r) => {
      const t = (x: any) => (x.allReflectedAfterSec === null ? `안 됨 (${x.watchSec / 60}분 관찰)` : sec(x.allReflectedAfterSec));
      return [
        r?.M3_stop_60s && `몰림 1분: ${t(r.M3_stop_60s)}`,
        r?.M3_stop_300s && `몰림 5분: ${t(r.M3_stop_300s)}`,
        sparseOf(r) && `30초 간격 (${sparseOf(r).downSec}초 중단): ${t(sparseOf(r))}`
      ]
        .filter(Boolean)
        .join(' / ');
    },
    keys: (r) => ['M3_stop_60s', 'M3_stop_300s', sparseKey(r) ?? '']
  },
  {
    metric: 'M3',
    item: '최종 DB·ES 불일치 건수',
    value: (r) =>
      [
        r?.M3_stop_60s && `몰림 1분: ${r.M3_stop_60s.finalDbEsMismatch.total}`,
        r?.M3_stop_300s && `몰림 5분: ${r.M3_stop_300s.finalDbEsMismatch.total}`,
        sparseOf(r) && `30초 간격: ${sparseOf(r).finalDbEsMismatch.total}`
      ]
        .filter(Boolean)
        .join(' / '),
    keys: (r) => ['M3_stop_60s', 'M3_stop_300s', sparseKey(r) ?? '']
  },
  { metric: 'M4', item: '에러 응답인데 DB에 저장된 건수 (/20)', value: (r) => (r?.M4_A ? `${r.M4_A.errorButSavedInDb} / ${r.M4_A.requests}` : ''), keys: () => ['M4_A'] },
  { metric: 'M4', item: '대사 후 ES 미반영 건수', value: (r) => (r?.M4_A ? `${r.M4_A.esNotReflectedAfterWait} (${r.M4_A.waitAfterRestoreSec}초 후)` : ''), keys: () => ['M4_A'] },
  { metric: 'M5', item: '저장→검색 반영 p50 / p95', value: (r) => (r?.M5 ? `${ms(r.M5.afterResponse.p50)} / ${ms(r.M5.afterResponse.p95)}` : ''), keys: () => ['M5'] },
  { metric: 'M6', item: '검색 p50 / p95 / 에러율', value: (r) => (r?.M6 ? `${ms(r.M6.median.p50)} / ${ms(r.M6.median.p95)} / ${pct(r.M6.median.errorRate)}` : ''), keys: () => ['M6'] },
  { metric: 'M7', item: '동시 담기 50회 에러 수', value: (r) => (r?.M7 ? String(r.M7.concurrency.errors) : ''), keys: () => ['M7'] },
  { metric: 'M7', item: '장바구니 행 수 / 최종 수량', value: (r) => (r?.M7 ? `${r.M7.concurrency.cartRows} / ${r.M7.concurrency.finalQuantity}` : ''), keys: () => ['M7'] },
  { metric: 'M7', item: '다른 상품 옵션 거절 여부', value: (r) => (r?.M7 ? (r.M7.otherItemOptionRejected ? '거절' : '통과 (거절 안 됨)') : ''), keys: () => ['M7'] },
  { metric: 'M8', item: '전환 중 검색 에러 수 / 재색인 시간', value: (r) => (r?.M8 ? `${r.M8.searchErrors} / ${sec(r.M8.reindexSec)}` : ''), keys: () => ['M8'] },
  { metric: 'M9', item: '힙 최대 사용률 / 브레이커 작동', value: (r) => (r?.M9 ? `${r.M9.heapUsedPercentMax}% / ${r.M9.breakersTripped}회` : ''), keys: () => ['M9'] }
];

/** 표에 값을 쓴 파일들의 환경 */
const usedEnvs = (r: R): any[] =>
  (r?.envs ?? []).filter(({ file }: any) => Object.keys(r!).some((k) => /^M\d/.test(k) && r![k]?.sourceFile === file)).map(({ env }: any) => env);

/** 환경 값, 다르면 측정일별 표시 */
function byDate(envs: any[], get: (env: any) => string) {
  const found = new Map<string, Set<string>>();
  for (const env of envs) {
    const v = get(env);
    found.set(v, (found.get(v) ?? new Set()).add(kstDate(env.measuredAt)));
  }
  if (found.size <= 1) return [...found.keys()].join('');
  return [...found].map(([v, d]) => `${v} (${[...d].join(', ')} 측정)`).join(' / ');
}

function conditions(title: string, r: R, out: string[]) {
  for (const { file, env } of r?.envs ?? []) {
    // 이 파일에서 온 지표 (지표별로 가장 나중 파일의 값을 쓰므로, 다른 파일에 덮인 지표는 빠짐)
    const metrics = Object.keys(r!)
      .filter((k) => /^M\d/.test(k) && r![k]?.sourceFile === file)
      .sort();
    if (!metrics.length) continue;
    envConditions(`${title} · \`${file}\` (${kstDate(env.measuredAt)} 측정 시작 시점)`, env, metrics, out);
  }
}

function envConditions(title: string, env: any, metrics: string[], out: string[]) {
  out.push(`### ${title}`, '', `- 이 조건에서 잰 지표: ${metrics.join(', ')}`);
  out.push(`- 실행 환경: ${env.machine.os} · Node ${env.versions.node} · Docker ${env.docker.version}`);
  if (env.conditions) {
    const c = env.conditions;
    out.push(`- load average (1분 / 5분 / 15분): ${c.loadAverage.join(' / ')}`);
    out.push(`- 여유 메모리: ${c.freeMemoryMB}MB (전체 ${env.machine.memoryGB}GB)`);
    out.push(`- 측정과 무관한 실행 중 컨테이너: ${c.otherContainers.length}개${c.otherContainers.length ? ` (${c.otherContainers.join(', ')})` : ''}`);
    out.push('- `docker ps`:', '', '```', ...c.dockerPs, '```');
  } else {
    out.push(`- 측정과 무관한 실행 중 컨테이너: ${env.docker.otherRunningContainers}개 (load average와 docker ps는 기록하지 않은 측정)`);
  }
  out.push('');
}

function main() {
  const { values } = parseArgs({ options: { before: { type: 'string' }, mid: { type: 'string' }, after: { type: 'string' } } });
  const before = load(values.before ?? baselineFiles());
  const mid = load(values.mid);
  const after = load(values.after);
  if (!before) throw new Error('변경 전 결과 파일이 없습니다 (bench/results/*-baseline.json).');

  const out: string[] = [];
  out.push('# 측정 결과', '');
  out.push('`npm run bench:report`로 만든 파일입니다. 직접 고치지 말고 결과 JSON에서 다시 만드세요.', '');
  out.push(`- 변경 전: ${before.sources.map((f: string) => `\`${f}\``).join(', ')} (\`baseline\`: \`v0-original\` + 로컬 환경·측정 도구)`);
  if (after) out.push(`- 변경 후: ${after.sources.map((f: string) => `\`${f}\``).join(', ')}`);
  out.push('- 조건: 로컬 Docker 단일 머신, 시드 데이터(난수 시드 고정). 포트폴리오에 수치를 쓸 때 이 조건을 함께 밝힙니다.');
  out.push('- 지표별로 가장 나중에 잰 값을 씁니다. 측정일 열이 지표마다 다른 이유입니다.', '');

  // 측정 환경
  const env = before.env;
  const envs = [...usedEnvs(before), ...usedEnvs(after)];
  if (env) {
    out.push('## 측정 환경', '', '| 항목 | 값 |', '| --- | --- |');
    out.push(`| CPU · 메모리 | ${env.machine.cpu} ${env.machine.cores}코어 · ${env.machine.memoryGB}GB |`);
    out.push(`| OS | ${byDate(envs, (e) => e.machine.os)} |`);
    out.push(`| Node | ${byDate(envs, (e) => e.versions.node)} |`);
    out.push(`| Docker | ${byDate(envs, (e) => e.docker.version)} |`);
    out.push(`| Docker 자원 한도 | ${byDate(envs, (e) => `CPU ${e.docker.cpus} · 메모리 ${e.docker.memoryGB}GB, ES 컨테이너 ${Math.round((e.docker.containerLimits['myform-es'].memoryBytes ?? 0) / 1024 / 1024)}MB`)} |`);
    out.push(`| Elasticsearch · PostgreSQL · Redis 버전 | ${byDate(envs, (e) => `${e.versions.elasticsearch} · ${e.versions.postgres} · ${e.versions.redis}`)} |`);
    out.push(`| ES 힙 | ${env.esHeapMaxMB}MB |`);
    out.push(`| 데이터 건수 (상품 / 요청서 / 제안서) | ${env.data.items} / ${env.data.requests} / ${env.data.proposals} (리폼러 ${env.data.reformers}, 사용자 ${env.data.users}) |`);
    out.push(`| 평가셋 검색어 수 | ${env.evalQueries}${before.M1?.evalVersion ? ` (v${before.M1.evalVersion})` : ''} |`, '');
  }

  out.push('## 측정 조건', '');
  out.push('응답 시간(M5·M6)은 다른 부하에 민감합니다. 그래서 변경 전과 후를 같은 조건에서 잽니다. 나머지 지표는 측정일에 따라 OS와 Node 버전이 다를 수 있어 파일마다 적습니다.', '');
  conditions('변경 전', before, out);
  if (after) conditions('변경 후', after, out);

  // 기록표
  out.push('## 기록표', '', '| 지표 | 세부 항목 | 변경 전 | 변경 후 | 측정일 |', '| --- | --- | --- | --- | --- |');
  let derived = false;
  for (const row of ROWS) {
    const b = row.value(before);
    if (b.includes('¹')) derived = true;
    const d = [dates(before, ...row.keys(before)), after ? dates(after, ...row.keys(after)) : ''].filter(Boolean).join(' / ');
    out.push(`| ${row.metric} | ${row.item} | ${b} | ${row.value(after)} | ${b || row.value(after) ? d : ''} |`);
  }
  out.push('');
  if (derived) {
    out.push('¹ 큐를 직접 확인하지 않은 측정이라, M2에서 색인에 연결되지 않은 것으로 확인된 쓰기(상품 수정 10, 요청서 삭제 10)를 등록되지 않은 것으로 셌습니다. 이후 측정은 쓰기마다 큐의 작업을 확인합니다.', '');
  }

  // M1 유형별
  const cats = ['고유명사', '조사·어미', '복합어·띄어쓰기', '동의어·은어', '오타'];
  const score = (r: R, cat: string) => num(r?.M1?.byCategory?.[cat]?.score ?? r?.M1?.byCategory?.[cat]?.recall10);
  out.push('## M1 검색어 유형별 Recall@10', '');
  out.push('Recall@10 = 상위 10개 안의 정답 수 ÷ min(정답 수, 10). 비동의어 유형(고유명사·조사·복합어·오타)은 검색어 표기를 그대로 쓴 정답(literalAnswers) 기준이고, 동의어·은어 유형은 전체 정답 기준입니다.', '');
  out.push('| 유형 | 변경 전 | 3단계 후 | 4단계 후 | LIKE 비교군 |', '| --- | --- | --- | --- | --- |');
  for (const c of cats) out.push(`| ${c} | ${score(before, c)} | ${score(mid, c)} | ${score(after, c)} | ${num(before.M1_LIKE?.byCategory?.[c]?.score)} |`);
  const h = (r: R, k: string) => num(r?.M1?.holdout?.[k]?.score);
  for (const k of ['검증용', '비검증용']) {
    out.push(`| (복합어·동의어 중 ${k}) | ${h(before, k)} | ${h(mid, k)} | ${h(after, k)} | ${num(before.M1_LIKE?.holdout?.[k]?.score)} |`);
  }
  out.push('');
  if (before.M1?.split) {
    const s = (r: R, a: string, b: string) => num(r?.M1?.split?.[a]?.[b]);
    out.push('### literal / 표기 차이', '');
    out.push('정답을 검색어 표기를 그대로 쓴 글(literal)과 다른 표기로 쓴 글(표기 차이)로 나눈 Recall@10입니다. 표기 차이는 동의어·표기 통일이 필요한 부분입니다.', '');
    out.push('| 구분 | 변경 전 | 3단계 후 | 4단계 후 | LIKE 비교군 |', '| --- | --- | --- | --- | --- |');
    for (const [a, label] of [['literal', 'literal 정답'], ['표기차이', '표기 차이 정답']]) {
      for (const b of ['비동의어', '동의어', '전체']) {
        out.push(`| ${label} · ${b === '전체' ? '전체' : `${b} 유형`} | ${s(before, a, b)} | ${s(mid, a, b)} | ${s(after, a, b)} | ${num(before.M1_LIKE?.split?.[a]?.[b])} |`);
      }
    }
    out.push('');
  }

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
    out.push('## M3 장애 방식별 (변경 전)', '');
    out.push('| 방식 | 부하 패턴 | 중단 | 쓰기 성공률 | 색인 작업 등록 | 등록된 작업의 반영 | 전부 반영 | 최종 불일치 (ES 누락 / 제목 다름 / DB에 없음) | 측정일 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const k of m3keys) {
      const x = before[k];
      const e = enqueueOf(before, x);
      const pattern = x.pattern === 'sparse' ? `30초 간격 (${x.writes.total}건, 마지막 쓰기 뒤 ${x.tailSec ?? x.everySec}초)` : `몰림 (${x.writes.total}건)`;
      const f = x.finalDbEsMismatch;
      out.push(
        `| ${x.mode === 'stop' ? 'docker stop (연결 거부)' : 'docker pause (응답 없음)'} | ${pattern} | ${num(x.downSec / 60, 1)}분 | ${pct(x.writes.successRate)} | ${e ? `${e.enqueued}/${e.enqueued + e.notEnqueued}${e.measured ? '' : ' ¹'}` : ''} | ${e ? `${e.reflected}/${e.enqueued}` : ''} | ${x.allReflectedAfterSec === null ? '안 됨' : sec(x.allReflectedAfterSec)} | ${f.total} (${f.missingInEs} / ${f.titleMismatch} / ${f.orphanInEs}) | ${kstDate(x.measuredAt)} |`
      );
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
  if (before.M5 || before.M6) out.push('## M5·M6 (변경 전)', '');
  if (before.M5) {
    const x = before.M5;
    out.push(`- M5 요청서 ${x.count}건: API 응답 후 → 검색 반영 p50 ${ms(x.afterResponse.p50)} / p95 ${ms(x.afterResponse.p95)}, 요청 시작 → 검색 반영 p50 ${ms(x.fromRequest.p50)} / p95 ${ms(x.fromRequest.p95)}, BullMQ 등록 → 완료 p50 ${ms(x.job.enqueueToFinish.p50)} / p95 ${ms(x.job.enqueueToFinish.p95)} (폴링 ${x.pollIntervalMs}ms)`);
  }
  if (before.M6) {
    out.push(`- M6 ${before.M6.config.runs}회: ${before.M6.runs.map((r: any) => `p50 ${r.p50} / p95 ${r.p95}ms, ${r.rps} req/s`).join(' · ')}`, '');
  }

  // 세부: M8 (변경 후에만 있음)
  if (after?.M8) {
    const x = after.M8;
    out.push('## M8 무중단 재색인 (변경 후)', '');
    out.push(`가상 사용자 ${x.config.vus}명이 검색하고 요청서를 ${x.config.writeEveryMs}ms마다 등록하는 동안 재색인했습니다. 재색인 시간은 ${x.config.runs}회의 중앙값, 나머지는 합계입니다.`, '');
    out.push(`- 검색 ${x.searches}회 (재색인 앞뒤 5초씩 포함, 재색인 중 ${x.searchesDuringReindex}회는 스크립트가 켜지는 시간 포함): 오류 ${x.searchErrors}, 빈 결과 ${x.emptyResults}`);
    out.push(`- 쓰기 실패 ${x.writeFailures}, 쓰기를 멈춘 뒤 DB·ES 불일치 ${x.lostWrites}건`);
    out.push(`- 회차별: ${x.runs.map((r: any) => `${r.docs}건 ${r.reindexSec}초, 검색 p95 ${r.before.p95}ms → 재색인 중 ${r.during.p95}ms`).join(' · ')}`, '');
  }

  writeFileSync('bench/RESULTS.md', out.join('\n') + '\n');
  console.log('bench/RESULTS.md를 만들었습니다.');
}

main();
