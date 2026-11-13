/**
 * M1 검색 품질 지표 공통 계산 (ES 검색과 LIKE 비교군이 같은 계산을 씁니다)
 *
 * 검색어마다 구해 평균합니다.
 * - Recall@10: 상위 10개 안의 정답 수 ÷ 전체 정답 수
 * - MRR@10: 상위 10개 안 첫 정답 순위의 역수 (없으면 0)
 * - Precision@10: 상위 10개 중 정답 수 ÷ 10
 * - 0건 비율: 결과가 하나도 없는 검색어 비율
 */
import { readFileSync } from 'fs';
import { DocType, mean, round } from './lib.js';

export interface EvalQuery {
  id: string;
  query: string;
  type: DocType;
  category: string;
  criterion: string;
  holdout: boolean;
  answers: string[];
}

export function loadQueries(): { fingerprint: string; queries: EvalQuery[] } {
  const file = JSON.parse(readFileSync('eval/queries.json', 'utf8'));
  return { fingerprint: file.seed.fingerprint, queries: file.queries };
}

export interface Ranked {
  ids: string[]; // 순위대로 (10개 이상이어도 됨)
  titles: string[];
  total: number; // 전체 결과 수
  ms: number;
}

export function scoreQuery(q: EvalQuery, r: Ranked) {
  const answers = new Set(q.answers);
  const top = r.ids.slice(0, 10);
  const hits = top.filter((id) => answers.has(id)).length;
  const firstRank = top.findIndex((id) => answers.has(id));
  return {
    id: q.id,
    query: q.query,
    type: q.type,
    category: q.category,
    holdout: q.holdout,
    answers: q.answers.length,
    total: r.total,
    hits,
    recall: round(hits / q.answers.length),
    mrr: round(firstRank === -1 ? 0 : 1 / (firstRank + 1)),
    precision: round(hits / 10),
    zero: r.total === 0,
    ms: r.ms,
    top10: top.map((id, i) => ({ id, title: r.titles[i], relevant: answers.has(id) }))
  };
}

type Scored = ReturnType<typeof scoreQuery>;

function summarize(rows: Scored[]) {
  return {
    queries: rows.length,
    recall10: mean(rows.map((r) => r.recall)),
    mrr10: mean(rows.map((r) => r.mrr)),
    precision10: mean(rows.map((r) => r.precision)),
    zeroRate: rows.length ? round(rows.filter((r) => r.zero).length / rows.length) : null
  };
}

export const CATEGORIES = ['고유명사', '조사·어미', '복합어·띄어쓰기', '동의어·은어', '오타'];

export function report(rows: Scored[]) {
  const byCategory = Object.fromEntries(CATEGORIES.map((c) => [c, summarize(rows.filter((r) => r.category === c))]));
  const holdoutCats = ['복합어·띄어쓰기', '동의어·은어'];
  const holdout = {
    검증용: summarize(rows.filter((r) => holdoutCats.includes(r.category) && r.holdout)),
    사전작업용: summarize(rows.filter((r) => holdoutCats.includes(r.category) && !r.holdout))
  };
  return { overall: summarize(rows), byCategory, holdout, queries: rows };
}

export function printReport(title: string, rep: ReturnType<typeof report>) {
  const line = (name: string, s: ReturnType<typeof summarize>) =>
    `${name.padEnd(12)} n=${String(s.queries).padStart(2)}  Recall@10 ${s.recall10?.toFixed(3)}  MRR ${s.mrr10?.toFixed(3)}  P@10 ${s.precision10?.toFixed(3)}  0건 ${s.zeroRate?.toFixed(3)}`;
  console.log(`\n[${title}]`);
  console.log(line('전체', rep.overall));
  for (const [c, s] of Object.entries(rep.byCategory)) console.log(line(c, s));
  console.log(line('검증용', rep.holdout.검증용));
  console.log(line('사전작업용', rep.holdout.사전작업용));
  console.log('\n검색어별 (정답 수 / 상위 10개 중 정답 / 전체 결과 수)');
  for (const r of rep.queries) {
    console.log(`  ${r.id} ${r.query.padEnd(16)} ${String(r.answers).padStart(3)} / ${String(r.hits).padStart(2)} / ${String(r.total).padStart(4)}  R@10 ${r.recall.toFixed(2)}`);
  }
}
