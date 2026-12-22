/**
 * M1 비교군: 같은 평가셋을 PostgreSQL ILIKE로 검색합니다.
 * ES 없이 '제목 또는 본문에 검색어가 그대로 들어 있는 글'을 최신순으로 찾는, 가장 단순한 구현입니다.
 *
 *   npm run bench:m1
 */
import { closeAll, DocType, now, prisma, round, saveResult } from './lib.js';
import { loadQueries, printReport, report, scoreQuery } from './m1-common.js';

const TABLES: Record<DocType, { table: string; pk: string }> = {
  ITEM: { table: 'item', pk: 'item_id' },
  PROPOSAL: { table: 'reform_proposal', pk: 'reform_proposal_id' },
  REQUEST: { table: 'reform_request', pk: 'reform_request_id' }
};

async function likeSearch(type: DocType, query: string) {
  const { table, pk } = TABLES[type];
  const pattern = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const start = now();
  // 테이블·컬럼 이름은 위의 고정 목록에서만 오고, 검색어는 파라미터로 넘깁니다.
  const rows = await prisma.$queryRawUnsafe<{ id: string; title: string; total: bigint }[]>(
    `SELECT ${pk}::text AS id, title, count(*) OVER () AS total
       FROM "${table}"
      WHERE title ILIKE $1 OR content ILIKE $1
      ORDER BY created_at DESC, ${pk}
      LIMIT 15`,
    pattern
  );
  return {
    ids: rows.map((r) => r.id),
    titles: rows.map((r) => r.title),
    total: rows.length ? Number(rows[0].total) : 0,
    ms: round(now() - start, 1)
  };
}

async function main() {
  const { version, fingerprint, queries } = loadQueries();
  const rows = [];
  for (const q of queries) rows.push(scoreQuery(q, await likeSearch(q.type, q.query)));
  const rep = report(rows);
  printReport('M1 비교군: PostgreSQL ILIKE', rep);
  saveResult('M1_LIKE', { engine: 'postgres-ilike', evalVersion: version, seedFingerprint: fingerprint, ...rep });
  await closeAll();
}

main().catch(async (err) => {
  console.error(err);
  await closeAll();
  process.exit(1);
});
