/**
 * 검색 평가셋(eval/queries.json)을 만듭니다. 개선 작업을 시작하기 전에 한 번만 실행하고, 이후에는 결과 파일을 고치지 않습니다.
 *
 *   npm run db:seed -- --labels eval/seed-labels.json
 *   npx tsx eval/build-queries.ts
 *
 * 정답은 검색 결과가 아니라 시드의 생성 속성(팀·품목·작업)으로 정합니다. 검색 엔진과 무관한 기준이라,
 * 변경 전·후 어느 쪽에도 유리하지 않습니다.
 *
 * 정답 기준(match)은 유형마다 확인하려는 현상만 드러나게 골랐습니다.
 * - 고유명사·조사·복합어·오타: 글에 실제로 쓴 표현(productWord)으로 판단합니다. 예를 들어 '크롭유니폼'의 정답은
 *   '유니폼'이라는 말을 쓴 크롭 글이고, '레플'이라고만 쓴 글은 넣지 않습니다. 동의어 문제가 섞이지 않게 하려는 것입니다.
 * - 동의어·은어: 같은 물건이면 어떤 표현을 썼든 정답입니다 (품목 key). 예: '레플리카'의 정답에 '레플'이라고 쓴 글 포함.
 * - holdout: true는 4단계에서 사전·동의어를 만들 때 보지 않는 검증용 검색어입니다.
 */
import { readFileSync, writeFileSync } from 'fs';

type DocType = 'ITEM' | 'PROPOSAL' | 'REQUEST';
type Category = '고유명사' | '조사·어미' | '복합어·띄어쓰기' | '동의어·은어' | '오타';

interface Label {
  type: DocType;
  id: string;
  title: string;
  generic: boolean;
  team: string | null;
  product: string;
  productWord: string;
  method: string;
  player: string | null;
}

/** 지정한 조건을 모두 만족하면 정답 (배열 안은 OR) */
interface Match {
  team?: string[];
  player?: string[];
  product?: string[]; // 품목 key
  productWord?: string[]; // 글에 쓴 품목 표현에 이 문자열이 들어 있음
  method?: string[]; // 작업 key
}

interface Spec {
  query: string;
  type: DocType;
  category: Category;
  criterion: string;
  match: Match;
  holdout?: boolean;
}

const SPECS: Spec[] = [
  // 고유명사
  { query: '토트넘', type: 'REQUEST', category: '고유명사', criterion: '토트넘 물건을 리폼하려는 요청서', match: { team: ['토트넘'] } },
  { query: 'LG 트윈스', type: 'ITEM', category: '고유명사', criterion: 'LG 트윈스 물건을 리폼한 상품', match: { team: ['LG 트윈스'] } },
  { query: 'KIA 타이거즈', type: 'REQUEST', category: '고유명사', criterion: 'KIA 타이거즈 물건을 리폼하려는 요청서', match: { team: ['KIA 타이거즈'] } },
  { query: '맨체스터 유나이티드', type: 'ITEM', category: '고유명사', criterion: '맨체스터 유나이티드 물건을 리폼한 상품', match: { team: ['맨체스터 유나이티드'] } },
  { query: '바이에른 뮌헨', type: 'PROPOSAL', category: '고유명사', criterion: '바이에른 뮌헨 물건 리폼 제안서', match: { team: ['바이에른 뮌헨'] } },
  { query: '강백호', type: 'ITEM', category: '고유명사', criterion: '강백호 선수 마킹이 있는 상품', match: { player: ['강백호'] } },
  { query: '메시', type: 'REQUEST', category: '고유명사', criterion: '메시 선수 마킹이 있거나 마킹하려는 요청서', match: { player: ['메시'] } },
  { query: '두산 베어스 유니폼', type: 'ITEM', category: '고유명사', criterion: "두산 베어스의 '유니폼'이라고 쓴 품목을 리폼한 상품", match: { team: ['두산 베어스'], productWord: ['유니폼'] } },
  { query: '레알 마드리드', type: 'REQUEST', category: '고유명사', criterion: '레알 마드리드 물건을 리폼하려는 요청서', match: { team: ['레알 마드리드'] } },
  { query: '한화 이글스', type: 'PROPOSAL', category: '고유명사', criterion: '한화 이글스 물건 리폼 제안서', match: { team: ['한화 이글스'] } },

  // 조사·어미
  { query: '유니폼을 크롭으로', type: 'REQUEST', category: '조사·어미', criterion: "'유니폼'을 크롭하려는 요청서", match: { productWord: ['유니폼'], method: ['crop'] } },
  { query: '레플리카를 원피스로', type: 'REQUEST', category: '조사·어미', criterion: "'레플리카'를 원피스로 리폼하려는 요청서", match: { productWord: ['레플리카'], method: ['dress'] } },
  { query: '유니폼을 에코백으로 만들고 싶어요', type: 'REQUEST', category: '조사·어미', criterion: "'유니폼'을 에코백으로 리폼하려는 요청서", match: { productWord: ['유니폼'], method: ['ecobag'] } },
  { query: '모자를 와펜으로 꾸미고 싶어요', type: 'REQUEST', category: '조사·어미', criterion: "'모자'(야구모자 포함)에 와펜·패치를 달려는 요청서", match: { productWord: ['모자'], method: ['patch'] } },
  { query: '토트넘 유니폼을', type: 'ITEM', category: '조사·어미', criterion: "토트넘의 '유니폼'이라고 쓴 품목을 리폼한 상품", match: { team: ['토트넘'], productWord: ['유니폼'] } },
  { query: '바람막이를 크롭으로', type: 'ITEM', category: '조사·어미', criterion: "'바람막이'를 크롭한 상품", match: { productWord: ['바람막이'], method: ['crop'] } },
  { query: '머플러를 쿠션 커버로', type: 'ITEM', category: '조사·어미', criterion: "'머플러'로 만든 쿠션 커버 상품", match: { productWord: ['머플러'], method: ['cushion'] } },
  { query: '응원 머플러가 있는데', type: 'REQUEST', category: '조사·어미', criterion: "'응원 머플러'를 리폼하려는 요청서", match: { productWord: ['응원 머플러'] } },

  // 복합어·띄어쓰기
  { query: '크롭유니폼', type: 'ITEM', category: '복합어·띄어쓰기', criterion: "'유니폼'을 크롭한 상품", match: { productWord: ['유니폼'], method: ['crop'] } },
  { query: '크롭 유니폼', type: 'ITEM', category: '복합어·띄어쓰기', criterion: "'유니폼'을 크롭한 상품", match: { productWord: ['유니폼'], method: ['crop'] }, holdout: true },
  { query: '유니폼 사이즈수선', type: 'REQUEST', category: '복합어·띄어쓰기', criterion: "'유니폼' 사이즈 수선 요청서", match: { productWord: ['유니폼'], method: ['resize'] } },
  { query: '유니폼마킹', type: 'PROPOSAL', category: '복합어·띄어쓰기', criterion: "'유니폼' 마킹 제안서", match: { productWord: ['유니폼'], method: ['marking'] }, holdout: true },
  { query: '레플원피스', type: 'REQUEST', category: '복합어·띄어쓰기', criterion: "'레플'(레플리카 포함)을 원피스로 리폼하려는 요청서", match: { productWord: ['레플'], method: ['dress'] } },
  { query: '유니폼에코백', type: 'ITEM', category: '복합어·띄어쓰기', criterion: "'유니폼'으로 만든 에코백 상품", match: { productWord: ['유니폼'], method: ['ecobag'] }, holdout: true },
  { query: '기장수선', type: 'PROPOSAL', category: '복합어·띄어쓰기', criterion: '기장 수선 제안서', match: { method: ['length'] } },
  { query: '토트넘유니폼', type: 'ITEM', category: '복합어·띄어쓰기', criterion: "토트넘의 '유니폼'이라고 쓴 품목을 리폼한 상품", match: { team: ['토트넘'], productWord: ['유니폼'] }, holdout: true },

  // 동의어·은어 (품목 key 기준: 어떤 표현으로 썼든 같은 물건이면 정답)
  { query: '저지 크롭', type: 'ITEM', category: '동의어·은어', criterion: '유니폼(유니폼·저지·져지)을 크롭한 상품', match: { product: ['uniform'], method: ['crop'] } },
  { query: '레플 마킹', type: 'REQUEST', category: '동의어·은어', criterion: '레플리카(레플·레플리카) 마킹 요청서', match: { product: ['replica'], method: ['marking'] }, holdout: true },
  { query: '레플리카 에코백', type: 'ITEM', category: '동의어·은어', criterion: '레플리카(레플·레플리카)로 만든 에코백 상품', match: { product: ['replica'], method: ['ecobag'] } },
  { query: '스퍼스', type: 'ITEM', category: '동의어·은어', criterion: '토트넘(스퍼스) 물건을 리폼한 상품', match: { team: ['토트넘'] }, holdout: true },
  { query: '엘지', type: 'REQUEST', category: '동의어·은어', criterion: 'LG 트윈스(엘지) 물건을 리폼하려는 요청서', match: { team: ['LG 트윈스'] } },
  { query: '오센틱 크롭', type: 'REQUEST', category: '동의어·은어', criterion: '어센틱(오센틱) 유니폼을 크롭하려는 요청서', match: { product: ['authentic'], method: ['crop'] }, holdout: true },
  { query: '츄리닝 크롭', type: 'ITEM', category: '동의어·은어', criterion: '트레이닝 자켓(트레이닝복·츄리닝)을 크롭한 상품', match: { product: ['training'], method: ['crop'] } },
  { query: '윈드브레이커 크롭', type: 'PROPOSAL', category: '동의어·은어', criterion: '바람막이(윈드브레이커) 크롭 제안서', match: { product: ['windbreaker'], method: ['crop'] }, holdout: true },

  // 오타
  { query: '유니퐁 크롭', type: 'ITEM', category: '오타', criterion: "'유니폼'을 크롭한 상품 (유니폼의 오타)", match: { productWord: ['유니폼'], method: ['crop'] } },
  { query: '레플리커 마킹', type: 'REQUEST', category: '오타', criterion: "'레플리카' 마킹 요청서 (레플리카의 오타)", match: { productWord: ['레플리카'], method: ['marking'] } },
  { query: '바람막기', type: 'ITEM', category: '오타', criterion: "'바람막이' 리폼 상품 (바람막이의 오타)", match: { productWord: ['바람막이'] } },
  { query: '맨체스타 유나이티드', type: 'PROPOSAL', category: '오타', criterion: '맨체스터 유나이티드 물건 리폼 제안서 (맨체스터의 오타)', match: { team: ['맨체스터 유나이티드'] } },
  { query: '유니폼 에코벡', type: 'ITEM', category: '오타', criterion: "'유니폼'으로 만든 에코백 상품 (에코백의 오타)", match: { productWord: ['유니폼'], method: ['ecobag'] } },
  { query: '아스널 유니펌', type: 'REQUEST', category: '오타', criterion: "아스널의 '유니폼'을 리폼하려는 요청서 (유니폼의 오타)", match: { team: ['아스널'], productWord: ['유니폼'] } }
];

function matches(doc: Label, m: Match): boolean {
  if (m.team && !m.team.includes(doc.team ?? '')) return false;
  if (m.player && !m.player.includes(doc.player ?? '')) return false;
  if (m.product && !m.product.includes(doc.product)) return false;
  if (m.productWord && !m.productWord.some((w) => doc.productWord.includes(w))) return false;
  if (m.method && !m.method.includes(doc.method)) return false;
  return true;
}

const labels = JSON.parse(readFileSync('eval/seed-labels.json', 'utf8')) as {
  seed: number;
  fingerprint: string;
  docs: Label[];
};

const queries = SPECS.map((spec, i) => {
  const answers = labels.docs
    .filter((d) => d.type === spec.type && matches(d, spec.match))
    .map((d) => d.id)
    .sort();
  return { id: `q${String(i + 1).padStart(2, '0')}`, ...spec, holdout: spec.holdout ?? false, answers };
});

const empty = queries.filter((q) => q.answers.length === 0);
if (empty.length) {
  throw new Error(`정답이 없는 검색어: ${empty.map((q) => q.query).join(', ')}`);
}

const output = {
  description: '내폼리폼 검색 평가셋. 정답은 개선 작업 전에 확정했고 이후 바꾸지 않습니다.',
  createdAt: '2026-11-14',
  seed: { seed: labels.seed, fingerprint: labels.fingerprint },
  queries
};
writeFileSync('eval/queries.json', JSON.stringify(output, null, 2) + '\n');

for (const q of queries) {
  console.log(`${q.id} ${q.category.padEnd(8)} ${q.type.padEnd(8)} ${String(q.answers.length).padStart(3)}  ${q.query}${q.holdout ? '  (검증용)' : ''}`);
}
console.log(`\n${queries.length}개 검색어, 정답 수 합계 ${queries.reduce((n, q) => n + q.answers.length, 0)}`);
