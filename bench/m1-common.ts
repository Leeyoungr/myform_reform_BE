/**
 * M1 검색 품질 지표 공통 계산 (ES 검색과 LIKE 비교군이 같은 계산을 씁니다)
 *
 * 검색어마다 구해 평균합니다.
 * - Recall@10: 상위 10개 안의 정답 수 ÷ min(정답 수, 10)
 * - MRR@10: 상위 10개 안 첫 정답 순위의 역수 (없으면 0)
 * - Precision@10: 상위 10개 중 정답 수 ÷ 10
 * - NDCG@10: 정답이 위에 있을수록 높은 점수 (정답을 모두 맨 위에 두면 1)
 * - 0건 비율: 결과가 하나도 없는 검색어 비율
 *
 * 정답(answers)은 사용자 의도 기준이라 같은 대상을 다른 표기로 쓴 글도 들어 있습니다. 그래서 둘로 나눠서도 봅니다.
 * - literal: 검색어의 핵심 단어를 글자 그대로 쓴 정답(literalAnswers)만의 Recall@10
 * - 표기 차이: 나머지 정답만의 Recall@10. 동의어·표기 통일이 필요한 부분입니다.
 *
 * 유형별 점수(score)
 * - 비동의어 유형(고유명사·조사·복합어·오타): literal Recall@10. 그 유형이 재려는 능력만 봅니다.
 * - 동의어·은어 유형: 전체 정답 Recall@10.
 * 전체 점수, MRR, Precision@10은 항상 전체 정답으로 계산합니다.
 */
import { readFileSync } from 'fs';
import { DocType, mean, round } from './lib.js';

export const SYNONYM = '동의어·은어';
export const CATEGORIES = ['고유명사', '조사·어미', '복합어·띄어쓰기', SYNONYM, '오타'];
const HOLDOUT_CATEGORIES = ['복합어·띄어쓰기', SYNONYM];

export interface EvalQuery {
  id: string;
  query: string;
  type: DocType;
  category: string;
  criterion: string;
  holdout: boolean;
  answers: string[];
  literalAnswers: string[];
}

const DEFAULT_QUERIES = 'eval/queries.json';

export function loadQueries(path = DEFAULT_QUERIES): { version?: number; fingerprint: string; queries: EvalQuery[] } {
  const file = JSON.parse(readFileSync(path, 'utf8'));
  if (path === DEFAULT_QUERIES && file.version !== 2) throw new Error('eval/queries.json이 v2가 아닙니다. npm run eval:build 후 npm run eval:validate를 실행하세요.');
  return { version: file.version, fingerprint: file.seed.fingerprint, queries: file.queries };
}

export interface Ranked {
  ids: string[]; // 순위대로 (10개 이상이어도 됨)
  titles: string[];
  total: number; // 전체 결과 수
  ms: number;
}

/** 상위 10개 안의 정답 수 ÷ min(정답 수, 10). 정답이 없으면 null */
function recallAt10(top: string[], answers: Set<string>): number | null {
  if (!answers.size) return null;
  return round(top.filter((id) => answers.has(id)).length / Math.min(answers.size, 10));
}

/** 정답 여부(0·1)로 계산한 NDCG@10 */
function ndcgAt10(top: string[], answers: Set<string>): number {
  const gain = (i: number) => 1 / Math.log2(i + 2);
  const dcg = top.reduce((sum, id, i) => sum + (answers.has(id) ? gain(i) : 0), 0);
  let ideal = 0;
  for (let i = 0; i < Math.min(answers.size, 10); i++) ideal += gain(i);
  return ideal ? round(dcg / ideal) : 0;
}

export function scoreQuery(q: EvalQuery, r: Ranked) {
  const answers = new Set(q.answers);
  const literal = new Set(q.literalAnswers);
  const variant = new Set(q.answers.filter((id) => !literal.has(id)));
  const top = r.ids.slice(0, 10);
  const hits = top.filter((id) => answers.has(id)).length;
  const firstRank = top.findIndex((id) => answers.has(id));
  const recall = recallAt10(top, answers)!;
  const literalRecall = recallAt10(top, literal);
  return {
    id: q.id,
    query: q.query,
    type: q.type,
    category: q.category,
    holdout: q.holdout,
    answers: q.answers.length,
    literalAnswers: literal.size,
    variantAnswers: variant.size,
    total: r.total,
    hits,
    recall,
    literalRecall,
    variantRecall: recallAt10(top, variant),
    score: q.category === SYNONYM ? recall : literalRecall,
    mrr: round(firstRank === -1 ? 0 : 1 / (firstRank + 1)),
    precision: round(hits / 10),
    ndcg: ndcgAt10(top, answers),
    zero: r.total === 0,
    ms: r.ms,
    top10: top.map((id, i) => ({ id, title: r.titles[i], relevant: answers.has(id), literal: literal.has(id) }))
  };
}

type Scored = ReturnType<typeof scoreQuery>;
const defined = (values: (number | null)[]) => values.filter((v): v is number => v !== null);

function summarize(rows: Scored[]) {
  return {
    queries: rows.length,
    score: mean(defined(rows.map((r) => r.score))),
    recall10: mean(rows.map((r) => r.recall)),
    literalRecall10: mean(defined(rows.map((r) => r.literalRecall))),
    variantRecall10: mean(defined(rows.map((r) => r.variantRecall))),
    variantQueries: rows.filter((r) => r.variantRecall !== null).length,
    mrr10: mean(rows.map((r) => r.mrr)),
    precision10: mean(rows.map((r) => r.precision)),
    ndcg10: mean(rows.map((r) => r.ndcg)),
    zeroRate: rows.length ? round(rows.filter((r) => r.zero).length / rows.length) : null
  };
}

export function report(rows: Scored[]) {
  // 기본 평가셋에 없는 유형은 뒤에 추가
  const categories = [...new Set([...CATEGORIES, ...rows.map((r) => r.category)])];
  const byCategory = Object.fromEntries(categories.map((c) => [c, summarize(rows.filter((r) => r.category === c))]));
  const inHoldoutCategories = rows.filter((r) => HOLDOUT_CATEGORIES.includes(r.category));
  const holdout = {
    검증용: summarize(inHoldoutCategories.filter((r) => r.holdout)),
    비검증용: summarize(inHoldoutCategories.filter((r) => !r.holdout))
  };
  const nonSynonym = rows.filter((r) => r.category !== SYNONYM);
  const synonym = rows.filter((r) => r.category === SYNONYM);
  // literal / 표기 차이: 검색어마다 해당하는 정답이 있을 때만 평균에 넣습니다.
  const split = {
    literal: { 비동의어: summarize(nonSynonym).literalRecall10, 동의어: summarize(synonym).literalRecall10, 전체: summarize(rows).literalRecall10 },
    표기차이: { 비동의어: summarize(nonSynonym).variantRecall10, 동의어: summarize(synonym).variantRecall10, 전체: summarize(rows).variantRecall10 },
    표기차이_검색어수: { 비동의어: summarize(nonSynonym).variantQueries, 동의어: summarize(synonym).variantQueries, 전체: summarize(rows).variantQueries }
  };
  return { overall: summarize(rows), byCategory, holdout, split, queries: rows };
}

const f = (v: number | null | undefined) => (v === null || v === undefined ? '  -  ' : v.toFixed(3));

export function printReport(title: string, rep: ReturnType<typeof report>) {
  console.log(`\n[${title}]  Recall@10 = 상위 10개 안의 정답 수 ÷ min(정답 수, 10)`);
  const o = rep.overall;
  console.log(`전체 (정답 전체 기준)  n=${o.queries}  Recall@10 ${f(o.recall10)}  MRR ${f(o.mrr10)}  P@10 ${f(o.precision10)}  NDCG@10 ${f(o.ndcg10)}  0건 ${f(o.zeroRate)}`);

  console.log('\n유형별 (점수: 비동의어 유형은 literal 정답, 동의어 유형은 전체 정답)');
  console.log('  유형              n   점수   literal  표기차이(검색어 수)  전체정답  P@10   NDCG@10');
  for (const [c, s] of Object.entries(rep.byCategory)) {
    console.log(`  ${c.padEnd(10)}  ${String(s.queries).padStart(2)}  ${f(s.score)}   ${f(s.literalRecall10)}   ${f(s.variantRecall10)} (${s.variantQueries})        ${f(s.recall10)}   ${f(s.precision10)}  ${f(s.ndcg10)}`);
  }

  console.log('\n검증용 / 비검증용 (복합어·동의어 유형)');
  for (const [name, s] of Object.entries(rep.holdout)) {
    console.log(`  ${name.padEnd(5)}  n=${s.queries}  점수 ${f(s.score)}  literal ${f(s.literalRecall10)}  표기차이 ${f(s.variantRecall10)}  전체정답 ${f(s.recall10)}  NDCG@10 ${f(s.ndcg10)}`);
  }

  console.log('\nliteral / 표기 차이');
  console.log(`  literal 정답   비동의어 ${f(rep.split.literal.비동의어)}  동의어 ${f(rep.split.literal.동의어)}  전체 ${f(rep.split.literal.전체)}`);
  console.log(`  표기 차이 정답  비동의어 ${f(rep.split.표기차이.비동의어)}  동의어 ${f(rep.split.표기차이.동의어)}  전체 ${f(rep.split.표기차이.전체)}`);

  console.log('\n검색어별 (정답 / literal · 상위 10개 중 정답 · 전체 결과 수)');
  for (const r of rep.queries) {
    console.log(`  ${r.id} ${r.query.padEnd(14)} ${String(r.answers).padStart(2)} / ${String(r.literalAnswers).padStart(2)} · ${String(r.hits).padStart(2)} · ${String(r.total).padStart(4)}  R@10 ${f(r.recall)}  literal ${f(r.literalRecall)}  표기차이 ${f(r.variantRecall)}${r.holdout ? '  (검증용)' : ''}`);
  }
}
