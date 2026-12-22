/**
 * 검색 평가셋(eval/queries.json) v2를 만듭니다.
 *
 *   npm run db:seed -- --dry-run --labels eval/seed-labels.json   # 시드를 고친 경우에만
 *   npx tsx eval/build-queries.ts
 *   npm run eval:validate
 *
 * 정답은 검색 결과가 아니라 시드의 생성 속성(팀·품목·작업·선수)으로 정합니다. 원칙과 규칙은 eval/README.md.
 * - answers: 사용자 의도 기준 전체 정답. 같은 대상을 다른 표기로 쓴 글도 포함합니다.
 * - literalAnswers: 정답 중 keyTerms를 모두 글자 그대로 포함한 글 (공백·대소문자 무시, 오타 유형은 바른 표기 기준).
 * 변경 전 측정을 시작한 뒤에는 이 파일과 queries.json을 고치지 않습니다.
 */
import { writeFileSync } from 'fs';
import { analyze, Category, Concept, DocType, EvalQuery, JERSEY, KeyTerm, loadLabels, Match } from './lib.js';

const VERSION = 2;
const CREATED_AT = '2026-11-17';

type Row = [query: string, type: DocType, criterion: string, match: Match, keyTerms: [string, Concept][], holdout?: 'holdout'];

const J = JERSEY;
const SPECS: Record<Category, Row[]> = {
  '고유명사': [
    ['토트넘', 'REQUEST', '토트넘 물건을 리폼하려는 요청서', { team: ['토트넘'] }, [['토트넘', 'team']]],
    ['롯데 자이언츠', 'ITEM', '롯데 자이언츠 물건을 리폼한 상품', { team: ['롯데 자이언츠'] }, [['롯데 자이언츠', 'team']]],
    ['KIA 타이거즈', 'REQUEST', 'KIA 타이거즈 물건을 리폼하려는 요청서', { team: ['KIA 타이거즈'] }, [['KIA 타이거즈', 'team']]],
    ['리버풀', 'ITEM', '리버풀 물건을 리폼한 상품', { team: ['리버풀'] }, [['리버풀', 'team']]],
    ['바이에른 뮌헨', 'PROPOSAL', '바이에른 뮌헨을 언급한 리폼 제안서', { team: ['바이에른 뮌헨'] }, [['바이에른 뮌헨', 'team']]],
    ['강백호', 'REQUEST', '강백호 선수 마킹이 있거나 마킹하려는 요청서', { player: ['강백호'] }, [['강백호', 'player']]],
    ['메시', 'REQUEST', '메시 선수 마킹이 있거나 마킹하려는 요청서', { player: ['메시'] }, [['메시', 'player']]],
    ['두산 베어스 유니폼', 'REQUEST', '두산 베어스 유니폼(레플리카·어센틱 포함)을 리폼하려는 요청서', { team: ['두산 베어스'], product: J }, [['두산 베어스', 'team'], ['유니폼', 'product']]],
    ['레알 마드리드', 'REQUEST', '레알 마드리드 물건을 리폼하려는 요청서', { team: ['레알 마드리드'] }, [['레알 마드리드', 'team']]],
    ['한화 이글스', 'PROPOSAL', '한화 이글스를 언급한 리폼 제안서', { team: ['한화 이글스'] }, [['한화 이글스', 'team']]]
  ],
  '조사·어미': [
    ['머플러로 쿠션 커버', 'REQUEST', '머플러로 쿠션 커버를 만들려는 요청서', { product: ['muffler'], method: ['cushion'] }, [['머플러', 'product'], ['쿠션 커버', 'method']]],
    ['레플리카를 쿠션 커버로', 'REQUEST', '레플리카(레플)로 쿠션 커버를 만들려는 요청서', { product: ['replica'], method: ['cushion'] }, [['레플리카', 'product'], ['쿠션 커버', 'method']]],
    ['유니폼을 에코백으로', 'REQUEST', '유니폼(레플리카·어센틱 포함)을 에코백으로 리폼하려는 요청서', { product: J, method: ['ecobag'] }, [['유니폼', 'product'], ['에코백', 'method']]],
    ['모자에 와펜', 'REQUEST', '모자(야구모자·볼캡)에 와펜·패치를 달려는 요청서', { product: ['cap'], method: ['patch'] }, [['모자', 'product'], ['와펜', 'method']]],
    ['토트넘 유니폼을', 'ITEM', '토트넘 유니폼(레플리카·어센틱 포함)을 리폼한 상품', { team: ['토트넘'], product: J }, [['토트넘', 'team'], ['유니폼', 'product']]],
    ['머플러를 에코백으로', 'ITEM', '머플러로 만든 에코백 상품', { product: ['muffler'], method: ['ecobag'] }, [['머플러', 'product'], ['에코백', 'method']]],
    ['머플러를 쿠션 커버로', 'ITEM', '머플러로 만든 쿠션 커버 상품', { product: ['muffler'], method: ['cushion'] }, [['머플러', 'product'], ['쿠션 커버', 'method']]],
    ['레플리카에 마킹', 'REQUEST', '레플리카(레플)에 마킹하려는 요청서', { product: ['replica'], method: ['marking'] }, [['레플리카', 'product'], ['마킹', 'method']]]
  ],
  '복합어·띄어쓰기': [
    ['크롭유니폼', 'PROPOSAL', '유니폼(레플리카·어센틱 포함) 크롭 제안서', { product: J, method: ['crop'] }, [['크롭', 'method'], ['유니폼', 'product']]],
    ['파리생제르맹', 'ITEM', '파리 생제르맹 물건을 리폼한 상품', { team: ['파리 생제르맹'] }, [['파리', 'team'], ['생제르맹', 'team']], 'holdout'],
    ['모자 사이즈수선', 'ITEM', '모자(야구모자·볼캡) 사이즈 수선 상품', { product: ['cap'], method: ['resize'] }, [['모자', 'product'], ['사이즈', 'method'], ['수선', 'method']]],
    ['포항스틸러스', 'REQUEST', '포항 스틸러스 물건을 리폼하려는 요청서', { team: ['포항 스틸러스'] }, [['포항', 'team'], ['스틸러스', 'team']], 'holdout'],
    ['야구모자 와펜', 'ITEM', '모자(야구모자·볼캡)에 와펜·패치를 단 상품', { product: ['cap'], method: ['patch'] }, [['야구', 'product'], ['모자', 'product'], ['와펜', 'method']]],
    ['키움히어로즈', 'ITEM', '키움 히어로즈 물건을 리폼한 상품', { team: ['키움 히어로즈'] }, [['키움', 'team'], ['히어로즈', 'team']], 'holdout'],
    ['레플리카 쿠션커버', 'ITEM', '레플리카(레플)로 만든 쿠션 커버 상품', { product: ['replica'], method: ['cushion'] }, [['레플리카', 'product'], ['쿠션', 'method'], ['커버', 'method']]],
    ['응원머플러 에코백', 'REQUEST', '머플러(응원 머플러)로 에코백을 만들려는 요청서', { product: ['muffler'], method: ['ecobag'] }, [['응원', 'product'], ['머플러', 'product'], ['에코백', 'method']], 'holdout']
  ],
  '동의어·은어': [
    ['저지 쿠션 커버', 'ITEM', '유니폼(저지·레플리카·어센틱)으로 만든 쿠션 커버 상품', { product: J, method: ['cushion'] }, [['저지', 'product'], ['쿠션 커버', 'method']]],
    ['스퍼스', 'PROPOSAL', '토트넘(스퍼스)을 언급한 리폼 제안서', { team: ['토트넘'] }, [['스퍼스', 'team']], 'holdout'],
    ['레플리카 에코백', 'ITEM', '레플리카(레플)로 만든 에코백 상품', { product: ['replica'], method: ['ecobag'] }, [['레플리카', 'product'], ['에코백', 'method']]],
    ['머플러 패치', 'REQUEST', '머플러에 패치(와펜)를 달려는 요청서', { product: ['muffler'], method: ['patch'] }, [['머플러', 'product'], ['패치', 'method']], 'holdout'],
    ['오센틱 마킹', 'REQUEST', '어센틱(오센틱) 유니폼에 마킹하려는 요청서', { product: ['authentic'], method: ['marking'] }, [['오센틱', 'product'], ['마킹', 'method']]],
    ['윈드브레이커 나시', 'PROPOSAL', '바람막이(윈드브레이커)를 민소매(나시)로 리폼하는 제안서', { product: ['windbreaker'], method: ['sleeveless'] }, [['윈드브레이커', 'product'], ['나시', 'method']], 'holdout'],
    ['츄리닝 크롭', 'ITEM', '트레이닝 자켓(트레이닝복·츄리닝)을 크롭한 상품', { product: ['training'], method: ['crop'] }, [['츄리닝', 'product'], ['크롭', 'method']]],
    ['바르사', 'PROPOSAL', 'FC 바르셀로나(바르사)를 언급한 리폼 제안서', { team: ['FC 바르셀로나'] }, [['바르사', 'team']], 'holdout']
  ],
  '오타': [
    ['어센딕 크롭', 'ITEM', '어센틱(오센틱) 유니폼을 크롭한 상품 (어센틱의 오타)', { product: ['authentic'], method: ['crop'] }, [['어센틱', 'product'], ['크롭', 'method']]],
    ['레플리커 마킹', 'ITEM', '레플리카(레플) 마킹 상품 (레플리카의 오타)', { product: ['replica'], method: ['marking'] }, [['레플리카', 'product'], ['마킹', 'method']]],
    ['머플라 와펜', 'ITEM', '머플러에 와펜·패치를 단 상품 (머플러의 오타)', { product: ['muffler'], method: ['patch'] }, [['머플러', 'product'], ['와펜', 'method']]],
    ['맨체스타 시티', 'ITEM', '맨체스터 시티 물건을 리폼한 상품 (맨체스터의 오타)', { team: ['맨체스터 시티'] }, [['맨체스터 시티', 'team']]],
    ['레플리카 와팬', 'PROPOSAL', '레플리카(레플)에 와펜·패치를 다는 제안서 (와펜의 오타)', { product: ['replica'], method: ['patch'] }, [['레플리카', 'product'], ['와펜', 'method']]],
    ['KT 위즈 유니펌', 'REQUEST', 'KT 위즈 유니폼(레플리카·어센틱 포함)을 리폼하려는 요청서 (유니폼의 오타)', { team: ['KT 위즈'], product: J }, [['KT 위즈', 'team'], ['유니폼', 'product']]]
  ]
};

const labels = loadLabels();
const queries: EvalQuery[] = [];
for (const [category, rows] of Object.entries(SPECS) as [Category, Row[]][]) {
  for (const [query, type, criterion, match, terms, holdout] of rows) {
    const keyTerms: KeyTerm[] = terms.map(([term, concept]) => ({ term, concept }));
    const a = analyze(labels, { type, match, keyTerms });
    queries.push({
      id: `q${String(queries.length + 1).padStart(2, '0')}`,
      query,
      type,
      category,
      holdout: holdout === 'holdout',
      criterion,
      match,
      keyTerms,
      answers: a.answers.map((d) => d.id).sort(),
      literalAnswers: a.literal.map((d) => d.id).sort()
    });
  }
}

const output = {
  version: VERSION,
  description:
    '내폼리폼 검색 평가셋 v2. 정답은 사용자 의도 기준이고(같은 대상을 다른 표기로 쓴 글 포함), 시드의 생성 속성으로 정했습니다. 변경 전 측정 이후에는 바꾸지 않습니다.',
  createdAt: CREATED_AT,
  seed: { seed: labels.seed, fingerprint: labels.fingerprint },
  recallAt10: '상위 10개 안의 정답 수 ÷ min(정답 수, 10)',
  queries
};
writeFileSync('eval/queries.json', JSON.stringify(output, null, 2) + '\n');

for (const q of queries) {
  console.log(
    `${q.id} ${q.category.padEnd(8)} ${q.type.padEnd(8)} 정답 ${String(q.answers.length).padStart(2)} / literal ${String(q.literalAnswers.length).padStart(2)}  ${q.query}${q.holdout ? '  (검증용)' : ''}`
  );
}
console.log(`\nv${VERSION}: ${queries.length}개 검색어, 정답 합계 ${queries.reduce((n, q) => n + q.answers.length, 0)}, 시드 ${labels.fingerprint}`);
