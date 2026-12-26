/**
 * M8 재색인 중 검색 오류 수와 재색인 시간
 *
 *   npm run bench:reindex                          # 3회
 *   npm run bench:reindex -- --runs 3 --vus 20 --write-every 200
 *
 * 1. 평가셋 검색어를 가상 사용자 20명이 계속 검색하고, 요청서를 0.2초마다 등록합니다 (둘 중 하나는 바로 삭제).
 * 2. 5초 뒤 서버와 다른 프로세스에서 npm run es:reindex와 같은 스크립트를 실행하고, 끝난 뒤 5초 더 검색합니다.
 * 3. 쓰기를 멈추고 DB와 ES가 같아질 때까지 기다려, 재색인 중 쓴 글의 유실을 확인합니다.
 *
 * - 검색 오류: 200이 아닌 응답(타임아웃 포함). 재색인 앞뒤 5초도 셉니다.
 * - 빈 결과: 시작 전에는 결과가 있던 검색어가 0건으로 나온 응답. 빈 인덱스로 전환되면 200이어도 여기에 잡힙니다.
 * - 재색인 시간: 스크립트가 출력한 시간 (새 인덱스 생성, 색인, 검사, 별칭 전환). 프로세스 시작 시간은 뺍니다.
 *
 * 별칭(search_integration)이 있어야 합니다. 이전 방식의 인덱스는 전환할 때 지워지므로 시작하지 않습니다.
 */
import { execFile } from 'child_process';
import { parseArgs } from 'util';
import { api, assertServerUp, bodies, closeAll, compareDbEs, es, INDEX, median, now, percentile, round, runTag, saveResult, seedTokens, sleep, waitFor } from './lib.js';
import { loadQueries } from './m1-common.js';

const AROUND_MS = 5000; // 재색인 앞뒤로 검색하는 시간
const SETTLE_MS = 60_000; // 쓴 글이 모두 반영되기를 기다리는 시간

interface Search {
  startedAt: number;
  endedAt: number;
  ms: number;
  status: number; // 0이면 응답 없음
  empty: boolean;
}

const aliasTargets = async () => Object.keys(await es.indices.getAlias({ name: INDEX }));

const search = (q: { type: string; query: string }) => api('GET', `/search?${new URLSearchParams({ type: q.type, query: q.query })}`);

/** scripts/reindex.ts를 다른 프로세스에서 실행 */
function reindex(): Promise<{ index: string; docs: number; ms: number }> {
  return new Promise((resolve, reject) =>
    execFile(process.execPath, ['--import', 'tsx', 'scripts/reindex.ts'], (error, stdout, stderr) => {
      const m = /→ (\S+) \((\d+)건, (\d+)ms\)/.exec(stdout);
      if (error || !m) reject(new Error(`재색인 실패\n${stdout}${stderr}`));
      else resolve({ index: m[1], docs: Number(m[2]), ms: Number(m[3]) });
    })
  );
}

function summarize(list: Search[]) {
  const ok = list.filter((s) => s.status === 200);
  return {
    requests: list.length,
    errors: list.length - ok.length,
    emptyResults: ok.filter((s) => s.empty).length,
    p50: percentile(ok.map((s) => s.ms), 50),
    p95: percentile(ok.map((s) => s.ms), 95)
  };
}

async function measure(run: number, vus: number, writeEveryMs: number, token: string) {
  const [before] = await aliasTargets();
  const tag = runTag();

  // 원래 0건인 검색어는 빈 결과로 세지 않음
  const queries: { type: string; query: string; hasResults: boolean }[] = [];
  for (const { type, query } of loadQueries().queries) {
    const res = await search({ type, query });
    if (res.status !== 200) throw new Error(`시작 전 검색 실패: ${res.status} ${query}`);
    queries.push({ type, query, hasResults: res.json.success.results.length > 0 });
  }

  const searches: Search[] = [];
  const writes = { created: 0, deleted: 0, failed: 0 };
  let running = true;

  const searching = Array.from({ length: vus }, async () => {
    while (running) {
      const q = queries[Math.floor(Math.random() * queries.length)];
      const startedAt = now();
      const res = await search(q);
      const empty = q.hasResults && res.status === 200 && !res.json?.success?.results?.length;
      searches.push({ startedAt, endedAt: now(), ms: res.ms, status: res.status, empty });
      if (res.status === 0) await sleep(50); // 연결 실패가 이어질 때 폭주 방지
    }
  });
  const writing = (async () => {
    for (let k = 1; running; k++) {
      const created = await api('POST', '/reform/request', { token, body: bodies.request(`M8 ${tag}-${k}`) });
      if (!created.ok) writes.failed++;
      else {
        writes.created++;
        if (k % 2 === 0) {
          const deleted = await api('DELETE', `/reform/request/${created.json.success}`, { token });
          if (deleted.ok) writes.deleted++;
          else writes.failed++;
        }
      }
      await sleep(writeEveryMs);
    }
  })();

  let start = 0;
  let end = 0;
  let result: Awaited<ReturnType<typeof reindex>>;
  try {
    await sleep(AROUND_MS);
    start = now();
    result = await reindex();
    end = now();
    await sleep(AROUND_MS);
  } finally {
    running = false;
    await Promise.all([...searching, writing]);
  }

  const targets = await aliasTargets();
  if (targets.length !== 1 || targets[0] !== result.index || result.index === before) throw new Error(`별칭이 전환되지 않음: ${before} → ${targets.join(', ')}`);

  const settledMs = await waitFor(async () => (await compareDbEs()).total === 0, SETTLE_MS, 200);
  const statuses: Record<string, number> = {};
  for (const s of searches) statuses[s.status] = (statuses[s.status] ?? 0) + 1;

  const data = {
    run,
    index: `${before} → ${result.index}`,
    docs: result.docs,
    reindexSec: round(result.ms / 1000, 2),
    processSec: round((end - start) / 1000, 2),
    statuses,
    total: summarize(searches),
    before: summarize(searches.filter((s) => s.endedAt < start)),
    during: summarize(searches.filter((s) => s.endedAt >= start && s.startedAt <= end)),
    after: summarize(searches.filter((s) => s.startedAt > end)),
    writes,
    settledSec: settledMs === null ? null : round(settledMs / 1000, 1), // 쓰기를 멈춘 뒤부터
    mismatch: await compareDbEs()
  };
  console.log(
    `  재색인 ${data.reindexSec}초 (${data.docs}건), 검색 ${data.total.requests}회 중 오류 ${data.total.errors}·빈 결과 ${data.total.emptyResults}, ` +
      `p95 ${data.before.p95}ms → 재색인 중 ${data.during.p95}ms, 쓰기 실패 ${writes.failed}, DB·ES 불일치 ${data.mismatch.total}`
  );
  return data;
}

async function main() {
  const { values } = parseArgs({
    options: {
      runs: { type: 'string', default: '3' },
      vus: { type: 'string', default: '20' },
      'write-every': { type: 'string', default: '200' }
    }
  });
  const runs = Number(values.runs);
  const vus = Number(values.vus);
  const writeEveryMs = Number(values['write-every']);

  await assertServerUp();
  if (!(await es.indices.existsAlias({ name: INDEX }))) throw new Error(`${INDEX} 별칭이 없습니다. npm run local:setup 뒤에 실행하세요.`);
  const mismatch = await compareDbEs();
  if (mismatch.total) throw new Error(`시작 전부터 DB와 ES가 다릅니다: ${JSON.stringify(mismatch)}`);
  const { user } = await seedTokens();

  const results: Awaited<ReturnType<typeof measure>>[] = [];
  for (let i = 1; i <= runs; i++) {
    console.log(`\n[M8] ${i}/${runs}회 (검색 ${vus}명, 쓰기 ${writeEveryMs}ms 간격)`);
    results.push(await measure(i, vus, writeEveryMs, user.token));
  }

  const sum = (pick: (r: (typeof results)[number]) => number) => results.reduce((n, r) => n + pick(r), 0);
  const m8 = {
    config: { runs, vus, writeEveryMs, aroundSec: AROUND_MS / 1000 },
    searches: sum((r) => r.total.requests),
    searchErrors: sum((r) => r.total.errors),
    emptyResults: sum((r) => r.total.emptyResults),
    searchesDuringReindex: sum((r) => r.during.requests),
    writeFailures: sum((r) => r.writes.failed),
    lostWrites: sum((r) => r.mismatch.total),
    reindexSec: median(results.map((r) => r.reindexSec * 1000))! / 1000,
    runs: results
  };
  console.log(
    `\nM8 합계: 검색 ${m8.searches}회 중 오류 ${m8.searchErrors}, 빈 결과 ${m8.emptyResults} (재색인 중 ${m8.searchesDuringReindex}회), ` +
      `DB·ES 불일치 ${m8.lostWrites}, 재색인 시간 중앙값 ${m8.reindexSec}초`
  );
  saveResult('M8', m8);
  await closeAll();
}

main().catch(async (err) => {
  console.error(err);
  await closeAll();
  process.exit(1);
});
