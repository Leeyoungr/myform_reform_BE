/**
 * 평가셋 공통 로직: 정답(answers), 표기 그대로인 정답(literalAnswers), 표기 차이 분석.
 * build-queries.ts(생성)와 validate-queries.ts(검사)가 같은 계산을 씁니다.
 *
 * 검색 API·ES·검색 결과는 쓰지 않습니다. 시드의 생성 속성과 문서 제목·본문(eval/seed-labels.json)만 봅니다.
 */
import { readFileSync } from 'fs';

export type DocType = 'ITEM' | 'PROPOSAL' | 'REQUEST';
export type Category = '고유명사' | '조사·어미' | '복합어·띄어쓰기' | '동의어·은어' | '오타';
export type Concept = 'team' | 'player' | 'product' | 'method';

export const CATEGORY_COUNTS: Record<Category, number> = {
  '고유명사': 10,
  '조사·어미': 8,
  '복합어·띄어쓰기': 8,
  '동의어·은어': 8,
  '오타': 6
};
export const SYNONYM: Category = '동의어·은어';
export const COMPOUND: Category = '복합어·띄어쓰기';

/** 유니폼(저지)과 그 하위 종류. '유니폼'·'저지' 검색의 의도에는 레플리카·어센틱 유니폼도 포함됩니다. */
export const JERSEY = ['uniform', 'replica', 'authentic'];

export interface KeyTerm {
  term: string; // 검색어의 핵심 단어. 오타 유형은 바른 표기
  concept: Concept;
}

/** 지정한 조건을 모두 만족하면 정답 (배열 안은 OR). 사용자 의도 기준이라 글에 쓴 표기는 따지지 않습니다. */
export interface Match {
  team?: string[]; // 정식 팀 이름. 그 팀을 어떤 표기로든 언급한 글만 정답
  player?: string[];
  product?: string[]; // 품목 key
  method?: string[]; // 작업 key
}

export interface QuerySpec {
  id: string;
  query: string;
  type: DocType;
  category: Category;
  holdout: boolean;
  criterion: string;
  match: Match;
  keyTerms: KeyTerm[];
}

export interface EvalQuery extends QuerySpec {
  answers: string[];
  literalAnswers: string[];
}

export interface Vocab {
  teams: { name: string; short: string; aliases: string[]; players: string[] }[];
  products: { key: string; variants: string[] }[];
  genericProducts: string[];
  methods: { key: string; variants: string[]; noun: string }[];
}

export interface Doc {
  type: DocType;
  id: string;
  title: string;
  content: string;
  generic: boolean;
  team: string | null;
  product: string;
  productWord: string;
  method: string;
  player: string | null;
  text: string; // 제목+본문, 공백 제거·소문자
}

export interface Labels {
  seed: number;
  fingerprint: string;
  vocab: Vocab;
  docs: Doc[];
}

/** 표기 비교용: 공백과 대소문자를 무시합니다. */
export const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();

export function loadLabels(path = 'eval/seed-labels.json'): Labels {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  if (!raw.vocab || raw.docs[0]?.content === undefined) {
    throw new Error(`${path}에 본문·표기 목록이 없습니다. npm run db:seed -- --dry-run --labels ${path} 로 다시 만드세요.`);
  }
  return { ...raw, docs: raw.docs.map((d: Doc) => ({ ...d, text: norm(`${d.title} ${d.content}`) })) };
}

export function teamForms(vocab: Vocab, teamName: string): string[] {
  const t = vocab.teams.find((x) => x.name === teamName);
  return t ? [...new Set([t.name, t.short, ...t.aliases])] : [];
}

/** 문서가 그 개념(팀·품목·작업·선수)을 실제로 쓴 표기들 */
export function docForms(doc: Doc, concept: Concept, vocab: Vocab): string[] {
  if (concept === 'team') return doc.team ? teamForms(vocab, doc.team).filter((f) => doc.text.includes(norm(f))) : [];
  if (concept === 'player') return doc.player ? [doc.player] : [];
  if (concept === 'product') return [doc.productWord];
  const m = vocab.methods.find((x) => x.key === doc.method);
  if (!m) return [];
  const forms = [...new Set([...m.variants, m.noun])].filter((f) => doc.text.includes(norm(f)));
  return forms.length ? forms : [m.noun];
}

export const mentionsTeam = (doc: Doc, vocab: Vocab) => docForms(doc, 'team', vocab).length > 0;

/** 의도 기준 정답. 팀 기준은 그 팀을 어떤 표기로든 언급한 글로 한정합니다. */
export function matchDocs(labels: Labels, type: DocType, match: Match): Doc[] {
  return labels.docs.filter((d) => {
    if (d.type !== type) return false;
    if (match.team && (!d.team || !match.team.includes(d.team) || !mentionsTeam(d, labels.vocab))) return false;
    if (match.player && (!d.player || !match.player.includes(d.player))) return false;
    if (match.product && !match.product.includes(d.product)) return false;
    if (match.method && !match.method.includes(d.method)) return false;
    return true;
  });
}

/** keyTerms를 모두 글자 그대로 포함하는가 (공백·대소문자 무시) */
export const isLiteral = (doc: Doc, keyTerms: KeyTerm[]) => keyTerms.every((k) => doc.text.includes(norm(k.term)));

/** 표기 차이가 생긴 개념의 계열. 유니폼·레플리카·어센틱은 한 계열로 봅니다. */
function family(doc: Doc, concept: Concept): string {
  if (concept === 'team') return `team:${doc.team}`;
  if (concept === 'player') return `player:${doc.player}`;
  if (concept === 'product') return `product:${JERSEY.includes(doc.product) ? 'jersey' : doc.product}`;
  return `method:${doc.method}`;
}

export interface Analysis {
  answers: Doc[];
  literal: Doc[];
  nonLiteral: Doc[];
  pairs: string[]; // literal이 아닌 정답을 찾는 데 필요한 표기 쌍 (예: 와펜↔패치)
  families: string[]; // 그 표기 차이가 속한 계열 (예: method:patch)
}

export function analyze(labels: Labels, spec: Pick<QuerySpec, 'type' | 'match' | 'keyTerms'>): Analysis {
  const answers = matchDocs(labels, spec.type, spec.match);
  const literal: Doc[] = [];
  const nonLiteral: Doc[] = [];
  const pairs = new Set<string>();
  const families = new Set<string>();
  for (const d of answers) {
    const missing = spec.keyTerms.filter((k) => !d.text.includes(norm(k.term)));
    if (!missing.length) {
      literal.push(d);
      continue;
    }
    nonLiteral.push(d);
    for (const k of missing) {
      families.add(family(d, k.concept));
      for (const f of docForms(d, k.concept, labels.vocab)) {
        if (norm(f) !== norm(k.term)) pairs.add([norm(k.term), norm(f)].sort().join('↔'));
      }
    }
  }
  return { answers, literal, nonLiteral, pairs: [...pairs].sort(), families: [...families].sort() };
}

/** 시드가 글에 쓰는 모든 표기를 띄어쓰기 단위로 나눈 단어 집합 */
export function vocabTokens(vocab: Vocab): Set<string> {
  const forms = [
    ...vocab.teams.flatMap((t) => [t.name, t.short, ...t.aliases, ...t.players]),
    ...vocab.products.flatMap((p) => p.variants),
    ...vocab.genericProducts,
    ...vocab.methods.flatMap((m) => [...m.variants, m.noun])
  ];
  return new Set(forms.flatMap((f) => f.split(/\s+/)).map((w) => w.toLowerCase()));
}

/**
 * 핵심 단어가 다른 표기의 앞부분으로 잘린 형태면 그 긴 표기를 돌려줍니다 (예: '레플' → '레플리카').
 * 이런 단어는 글자 비교로는 긴 표기를 쓴 글도 포함하는 것처럼 보이지만, 검색에서는 다른 단어(동의어)입니다.
 * 나머지 부분도 독립된 표기면 복합어라서 해당하지 않습니다 (예: '야구' + '모자' = '야구모자').
 */
export function truncationOf(term: string, vocab: Vocab): string | null {
  const tokens = vocabTokens(vocab);
  for (const w of term.split(/\s+/).map((x) => x.toLowerCase())) {
    for (const t of tokens) {
      if (t !== w && t.startsWith(w) && !tokens.has(t.slice(w.length))) return t;
    }
  }
  return null;
}
