/**
 * 평가셋(eval/queries.json) 검사. 위반이 하나라도 있으면 종료 코드 1로 끝납니다.
 *
 *   npm run eval:validate
 *
 * 검사 항목 (자세한 설명은 eval/README.md)
 * - 무결성: 버전, 시드 fingerprint(시드 코드 = seed-labels.json = queries.json), 저장된 answers·literalAnswers가
 *   기준(match·keyTerms)으로 다시 계산한 값과 같은지, 팀 기준 정답이 실제로 그 팀을 언급하는지,
 *   '유니폼'·'저지' 검색어가 레플리카·어센틱을 포함하는지
 * - 규칙 A: 비동의어 유형은 literalAnswers 3개 이상, keyTerms가 다른 표기의 앞부분(예: 레플 ⊂ 레플리카)이 아님
 * - 규칙 B: 동의어 유형은 literal이 아닌 정답 1개 이상 (절반 미만이면 경고)
 * - 규칙 C: 검증용 검색어가 비검증용과 표기 쌍·계열·복합어 구성 단어·정답 집합을 공유하지 않음
 * - 규칙 D: 조사·어미 유형은 조사가 붙은 명사구 (용언으로 끝나는 문장형 금지)
 * - 규칙 E: 40개, 유형별 10·8·8·8·6, 검증용은 복합어 4·동의어 4, 정답 3~10개, 타입 분포
 */
import { readFileSync } from 'fs';
import { generateSeed } from '../scripts/seed.js';
import {
  analyze,
  Analysis,
  CATEGORY_COUNTS,
  Category,
  COMPOUND,
  DocType,
  EvalQuery,
  JERSEY,
  loadLabels,
  mentionsTeam,
  norm,
  SYNONYM,
  truncationOf
} from './lib.js';

const JOSA = ['으로', '에서', '을', '를', '이', '가', '은', '는', '에', '로', '와', '과', '의', '도'];
const PREDICATE_ENDING = /(요|다|데|고|서|면|까|죠|네)$/;
/** 타입 분포 기준 (v1의 분포). 각 타입이 이 값에서 ±2 안이어야 합니다. */
const TYPE_REFERENCE: Record<DocType, number> = { ITEM: 18, REQUEST: 16, PROPOSAL: 6 };

const file = JSON.parse(readFileSync('eval/queries.json', 'utf8'));
const queries: EvalQuery[] = file.queries;
const labels = loadLabels();

const errors: { rule: string; id: string; message: string }[] = [];
const warnings: { rule: string; id: string; message: string }[] = [];
const fail = (rule: string, id: string, message: string) => errors.push({ rule, id, message });
const warn = (rule: string, id: string, message: string) => warnings.push({ rule, id, message });
const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

// ─── 무결성 ────────────────────────────────────────────────────
if (file.version !== 2) fail('무결성', '-', `version이 2가 아닙니다: ${file.version}`);
const seedFingerprint = generateSeed().fingerprint;
if (labels.fingerprint !== seedFingerprint) {
  fail('무결성', '-', `seed-labels.json(${labels.fingerprint})이 현재 시드 코드(${seedFingerprint})와 다릅니다. 라벨과 평가셋을 다시 만드세요.`);
}
if (file.seed?.fingerprint !== labels.fingerprint) {
  fail('무결성', '-', `queries.json의 fingerprint(${file.seed?.fingerprint})가 seed-labels.json(${labels.fingerprint})과 다릅니다.`);
}
if (new Set(queries.map((q) => q.id)).size !== queries.length) fail('무결성', '-', '검색어 id가 겹칩니다.');
if (new Set(queries.map((q) => `${q.type}:${norm(q.query)}`)).size !== queries.length) fail('무결성', '-', '같은 타입에 같은 검색어가 있습니다.');

const docById = new Map(labels.docs.map((d) => [d.id, d]));
const analysis = new Map<string, Analysis>();
for (const q of queries) {
  const a = analyze(labels, q);
  analysis.set(q.id, a);
  if (!sameSet(q.answers, a.answers.map((d) => d.id))) fail('무결성', q.id, 'answers가 기준(match)으로 다시 계산한 정답과 다릅니다.');
  if (!sameSet(q.literalAnswers, a.literal.map((d) => d.id))) fail('무결성', q.id, 'literalAnswers가 keyTerms로 다시 계산한 값과 다릅니다.');
  for (const id of q.answers) {
    const d = docById.get(id);
    if (!d) fail('무결성', q.id, `정답 ${id}가 시드에 없습니다.`);
    else if (d.type !== q.type) fail('무결성', q.id, `정답 ${id}의 타입이 ${d.type}입니다.`);
    else if (q.match.team && !mentionsTeam(d, labels.vocab)) {
      fail('팀 언급', q.id, `정답 ${id}「${d.title}」에 ${d.team}의 어떤 표기도 없습니다.`);
    }
  }
  if (!q.keyTerms?.length) fail('무결성', q.id, 'keyTerms가 없습니다.');
  const jerseyTerm = q.keyTerms.find((k) => k.concept === 'product' && ['유니폼', '저지', '져지'].includes(k.term));
  if (jerseyTerm && !JERSEY.every((p) => q.match.product?.includes(p))) {
    fail('하위 종류', q.id, `'${jerseyTerm.term}' 검색어의 정답 기준에 레플리카·어센틱이 빠졌습니다.`);
  }
}

// ─── 규칙 A·B ──────────────────────────────────────────────────
for (const q of queries) {
  const a = analysis.get(q.id)!;
  if (q.category !== SYNONYM) {
    if (a.literal.length < 3) fail('A', q.id, `literalAnswers가 ${a.literal.length}개입니다 (3개 이상이어야 함).`);
    for (const k of q.keyTerms) {
      const longer = truncationOf(k.term, labels.vocab);
      if (longer) fail('A', q.id, `핵심 단어 '${k.term}'이 다른 표기 '${longer}'의 앞부분입니다. 비동의어 유형에 쓸 수 없습니다.`);
    }
  } else {
    if (a.nonLiteral.length < 1) fail('B', q.id, '검색어 표기를 쓰지 않은 정답이 없습니다.');
    else if (a.nonLiteral.length * 2 < a.answers.length) {
      warn('B', q.id, `표기가 다른 정답이 ${a.nonLiteral.length}/${a.answers.length}개로 절반에 못 미칩니다.`);
    }
  }
}

// ─── 규칙 C ────────────────────────────────────────────────────
const rest = queries.filter((q) => !q.holdout);
const restPairs = new Map<string, string[]>();
const restFamilies = new Map<string, string[]>();
for (const q of rest) {
  const a = analysis.get(q.id)!;
  for (const p of a.pairs) restPairs.set(p, [...(restPairs.get(p) ?? []), q.id]);
  for (const f of a.families) restFamilies.set(f, [...(restFamilies.get(f) ?? []), q.id]);
}
const restCompoundTerms = new Map<string, string[]>();
for (const q of rest.filter((x) => x.category === COMPOUND)) {
  for (const k of q.keyTerms) restCompoundTerms.set(norm(k.term), [...(restCompoundTerms.get(norm(k.term)) ?? []), q.id]);
}
for (const q of queries.filter((x) => x.holdout)) {
  const a = analysis.get(q.id)!;
  for (const p of a.pairs) {
    if (restPairs.has(p)) fail('C', q.id, `표기 쌍 ${p}이 비검증용 ${restPairs.get(p)!.join('·')}의 정답에도 필요합니다.`);
  }
  for (const f of a.families) {
    if (restFamilies.has(f)) fail('C', q.id, `표기 차이 계열 ${f}이 비검증용 ${restFamilies.get(f)!.join('·')}과 겹칩니다.`);
  }
  if (q.category === COMPOUND) {
    for (const k of q.keyTerms) {
      const used = restCompoundTerms.get(norm(k.term));
      if (used) fail('C', q.id, `구성 단어 '${k.term}'이 비검증용 복합어 ${used.join('·')}의 keyTerms에도 있습니다.`);
    }
  }
  for (const o of rest) {
    if (sameSet(q.answers, o.answers)) fail('C', q.id, `정답 집합이 비검증용 ${o.id}와 같습니다.`);
  }
}

// ─── 규칙 D ────────────────────────────────────────────────────
for (const q of queries.filter((x) => x.category === '조사·어미')) {
  if (PREDICATE_ENDING.test(q.query.trim())) fail('D', q.id, `용언으로 끝나는 문장형입니다: '${q.query}'`);
  const hasJosa = q.keyTerms.some((k) => JOSA.some((j) => q.query.includes(k.term + j)));
  if (!hasJosa) fail('D', q.id, `핵심 단어에 조사가 붙은 명사구가 아닙니다: '${q.query}'`);
}

// ─── 규칙 E ────────────────────────────────────────────────────
if (queries.length !== 40) fail('E', '-', `검색어가 ${queries.length}개입니다 (40개여야 함).`);
for (const [category, expected] of Object.entries(CATEGORY_COUNTS) as [Category, number][]) {
  const n = queries.filter((q) => q.category === category).length;
  if (n !== expected) fail('E', '-', `${category} 유형이 ${n}개입니다 (${expected}개여야 함).`);
  const h = queries.filter((q) => q.category === category && q.holdout).length;
  const expectedHoldout = category === COMPOUND || category === SYNONYM ? 4 : 0;
  if (h !== expectedHoldout) fail('E', '-', `${category} 유형의 검증용이 ${h}개입니다 (${expectedHoldout}개여야 함).`);
}
for (const q of queries) {
  if (q.answers.length < 3 || q.answers.length > 10) fail('E', q.id, `정답이 ${q.answers.length}개입니다 (3~10개여야 함).`);
}
const typeCount = (t: DocType) => queries.filter((q) => q.type === t).length;
for (const t of Object.keys(TYPE_REFERENCE) as DocType[]) {
  if (Math.abs(typeCount(t) - TYPE_REFERENCE[t]) > 2) fail('E', '-', `${t} 검색어가 ${typeCount(t)}개입니다 (기준 ${TYPE_REFERENCE[t]}±2).`);
}

// ─── 출력 ──────────────────────────────────────────────────────
const RULES = ['무결성', '팀 언급', '하위 종류', 'A', 'B', 'C', 'D', 'E'];
console.log(`평가셋 v${file.version} · 검색어 ${queries.length}개 · 시드 ${file.seed?.fingerprint}`);
console.log(`타입: ITEM ${typeCount('ITEM')} / REQUEST ${typeCount('REQUEST')} / PROPOSAL ${typeCount('PROPOSAL')}`);
console.log('');
for (const q of queries) {
  const a = analysis.get(q.id)!;
  const bad = errors.filter((e) => e.id === q.id).map((e) => e.rule);
  console.log(
    `${bad.length ? '❌' : '✅'} ${q.id} ${q.category.padEnd(8)} ${q.type.padEnd(8)} 정답 ${String(a.answers.length).padStart(2)} · literal ${String(a.literal.length).padStart(2)} · 표기 차이 ${String(a.nonLiteral.length).padStart(2)}  ${q.query}${q.holdout ? ' (검증용)' : ''}${bad.length ? `  ← ${[...new Set(bad)].join(',')}` : ''}`
  );
}
console.log('');
for (const rule of RULES) {
  const n = errors.filter((e) => e.rule === rule).length;
  console.log(`${n ? '❌' : '✅'} ${rule.length === 1 ? `규칙 ${rule}` : rule}: ${n ? `위반 ${n}건` : '통과'}`);
}
for (const w of warnings) console.log(`⚠️  [${w.rule}] ${w.id} ${w.message}`);
if (errors.length) {
  console.log('');
  for (const e of errors) console.log(`  [${e.rule}] ${e.id} ${e.message}`);
  console.log(`\n위반 ${errors.length}건`);
  process.exit(1);
}
console.log('\n모든 규칙 통과');
