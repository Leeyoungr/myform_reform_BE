/**
 * M1 검색 품질: 평가셋을 검색 API(GET /search)로 보내 유형별 Recall@10, MRR, Precision@10, NDCG@10, 0건 비율을 냅니다.
 *
 *   npm run bench:m1
 *   npm run bench:new48                                  # 사전을 확정한 뒤 만든 48개 (결과 키: M1_NEW48)
 */
import { basename } from 'path';
import { parseArgs } from 'util';
import { api, assertServerUp, closeAll, saveResult } from './lib.js';
import { loadQueries, printReport, report, scoreQuery } from './m1-common.js';

async function main() {
  await assertServerUp();
  const { values } = parseArgs({ options: { queries: { type: 'string' } } });
  const { version, fingerprint, queries } = loadQueries(values.queries);
  // eval/queries-new48.json → M1_NEW48
  const key = values.queries ? basename(values.queries, '.json').replace(/^queries/, 'M1').replace(/-/g, '_').toUpperCase() : 'M1';
  const rows = [];
  for (const q of queries) {
    const res = await api('GET', `/search?type=${q.type}&query=${encodeURIComponent(q.query)}`);
    if (!res.ok) throw new Error(`${q.id} ${q.query}: 검색 실패 ${res.status} ${JSON.stringify(res.json ?? res.error)}`);
    const results: { id: string; title: string }[] = res.json.success.results;
    rows.push(
      scoreQuery(q, {
        ids: results.map((r) => r.id),
        titles: results.map((r) => r.title),
        total: res.json.success.totalCount,
        ms: res.ms
      })
    );
  }
  const rep = report(rows);
  printReport(`${key} ES 검색 (GET /search)`, rep);
  saveResult(key, { engine: 'elasticsearch', evalVersion: version, seedFingerprint: fingerprint, ...rep });
  await closeAll();
}

main().catch(async (err) => {
  console.error(err);
  await closeAll();
  process.exit(1);
});
