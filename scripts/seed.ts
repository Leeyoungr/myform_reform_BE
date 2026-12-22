/**
 * 측정용 시드 데이터 (로컬 전용)
 *
 *   npm run db:seed
 *   npm run db:seed -- --labels eval/seed-labels.json   # 문서별 생성 속성·본문·표기 목록도 저장 (평가셋 정답의 근거)
 *   npm run db:seed -- --dry-run --labels eval/seed-labels.json   # DB에 쓰지 않고 파일만 생성
 *
 * - public 스키마의 모든 테이블을 비운 뒤 다시 채웁니다. DATABASE_URL이 localhost가 아니면 실행하지 않습니다.
 * - 같은 SEED로 돌리면 ID·제목·본문·작성일까지 항상 같은 데이터가 나옵니다.
 *   평가셋(eval/queries.json)의 정답이 문서 ID라서, ID를 DB의 uuid_generate_v4()에 맡기지 않고 여기서 만듭니다.
 * - 문서마다 난수 흐름을 따로 써서, 한 테이블의 건수를 바꿔도 다른 문서의 내용은 바뀌지 않습니다.
 * - 마지막에 출력하는 fingerprint가 같으면 같은 데이터입니다.
 */
import { createHash } from 'crypto';
import { writeFileSync } from 'fs';
import { pathToFileURL } from 'url';
import { parseArgs } from 'util';
import dotenv from 'dotenv';
import { PrismaClient, Prisma } from '@prisma/client';

dotenv.config({ quiet: true });

const SEED = 20261113;
const COUNTS = { reformers: 24, users: 60, items: 300, proposals: 200, requests: 300 };
const BASE_DATE = Date.UTC(2025, 11, 1); // 2025-12-01, 프로젝트 시작 무렵
const SPAN_DAYS = 90;

// ─── 결정적 난수와 ID ───────────────────────────────────────────

function sha256(text: string): Buffer {
  return createHash('sha256').update(text).digest();
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rng = () => number;

function stream(label: string): Rng {
  return mulberry32(sha256(`${SEED}:${label}`).readUInt32BE(0));
}

/** 라벨로 정해지는 UUID v4 형식 값 */
function uuidFrom(...parts: (string | number)[]): string {
  const h = sha256([SEED, ...parts].join(':'));
  h[6] = (h[6] & 0x0f) | 0x40;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

const int = (rng: Rng, min: number, max: number) => min + Math.floor(rng() * (max - min + 1));
const pick = <T>(rng: Rng, arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];
const chance = (rng: Rng, p: number) => rng() < p;
const round = (n: number, unit: number) =>
  Number((Math.round(n / unit) * unit).toFixed(unit < 1 ? 1 : 0));
const dateAt = (rng: Rng) =>
  new Date(BASE_DATE + Math.floor(rng() * SPAN_DAYS * 24 * 60) * 60_000);

// ─── 조사 ──────────────────────────────────────────────────────

// 영문 약칭(LG, KIA, SSG, NC, KT, PSG 등)은 모두 받침 없이 읽힙니다.
const DIGIT_BATCHIM: Record<string, boolean> = {
  '0': true, '1': true, '2': false, '3': true, '4': false,
  '5': false, '6': true, '7': true, '8': true, '9': false
};

function lastSyllable(word: string): { batchim: boolean; rieul: boolean } {
  const ch = word.trim().slice(-1);
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28;
    return { batchim: jong !== 0, rieul: jong === 8 };
  }
  if (ch in DIGIT_BATCHIM) return { batchim: DIGIT_BATCHIM[ch], rieul: ch === '1' || ch === '7' || ch === '8' };
  return { batchim: false, rieul: false };
}

/** josa('유니폼', '을/를') → '유니폼을' */
function josa(word: string, pair: '을/를' | '이/가' | '은/는' | '과/와' | '으로/로'): string {
  const { batchim, rieul } = lastSyllable(word);
  const [withB, withoutB] = pair.split('/');
  if (pair === '으로/로') return word + (batchim && !rieul ? withB : withoutB);
  return word + (batchim ? withB : withoutB);
}

// ─── 어휘 ──────────────────────────────────────────────────────

type Sport = 'baseball' | 'football';
interface Team {
  name: string;
  short: string;
  aliases: string[];
  sport: Sport;
  league: 'KBO' | 'K리그' | '해외축구';
  players: string[];
}

const TEAMS: Team[] = [
  { name: 'LG 트윈스', short: 'LG', aliases: ['엘지', '엘지 트윈스'], sport: 'baseball', league: 'KBO', players: ['오지환', '박해민'] },
  { name: '두산 베어스', short: '두산', aliases: ['베어스'], sport: 'baseball', league: 'KBO', players: ['양의지', '곽빈'] },
  { name: 'KIA 타이거즈', short: 'KIA', aliases: ['기아', '기아 타이거즈'], sport: 'baseball', league: 'KBO', players: ['김도영', '양현종'] },
  { name: '삼성 라이온즈', short: '삼성', aliases: ['라이온즈'], sport: 'baseball', league: 'KBO', players: ['구자욱', '원태인'] },
  { name: '롯데 자이언츠', short: '롯데', aliases: ['자이언츠'], sport: 'baseball', league: 'KBO', players: ['전준우', '윤동희'] },
  { name: '한화 이글스', short: '한화', aliases: ['이글스'], sport: 'baseball', league: 'KBO', players: ['류현진', '문동주'] },
  { name: 'SSG 랜더스', short: 'SSG', aliases: ['랜더스'], sport: 'baseball', league: 'KBO', players: ['최정', '김광현'] },
  { name: 'NC 다이노스', short: 'NC', aliases: ['엔씨', '다이노스'], sport: 'baseball', league: 'KBO', players: ['박건우'] },
  { name: 'KT 위즈', short: 'KT', aliases: ['위즈'], sport: 'baseball', league: 'KBO', players: ['강백호'] },
  { name: '키움 히어로즈', short: '키움', aliases: ['히어로즈'], sport: 'baseball', league: 'KBO', players: ['송성문'] },
  { name: '울산 HD', short: '울산', aliases: ['울산 현대'], sport: 'football', league: 'K리그', players: ['김영권'] },
  { name: '전북 현대', short: '전북', aliases: ['전북 현대모터스'], sport: 'football', league: 'K리그', players: ['이동국'] },
  { name: 'FC서울', short: '서울', aliases: ['FC 서울'], sport: 'football', league: 'K리그', players: ['기성용'] },
  { name: '수원 삼성', short: '수원', aliases: ['수원 블루윙즈'], sport: 'football', league: 'K리그', players: ['염기훈'] },
  { name: '포항 스틸러스', short: '포항', aliases: ['스틸러스'], sport: 'football', league: 'K리그', players: [] },
  { name: '토트넘', short: '토트넘', aliases: ['토트넘 홋스퍼', '스퍼스'], sport: 'football', league: '해외축구', players: ['손흥민', '케인', '매디슨'] },
  { name: '맨체스터 유나이티드', short: '맨유', aliases: ['맨체스터유나이티드'], sport: 'football', league: '해외축구', players: ['박지성', '호날두', '브루노'] },
  { name: '맨체스터 시티', short: '맨시티', aliases: ['맨체스터시티'], sport: 'football', league: '해외축구', players: ['홀란드', '더브라위너'] },
  { name: '리버풀', short: '리버풀', aliases: ['LFC'], sport: 'football', league: '해외축구', players: ['살라', '제라드'] },
  { name: '아스널', short: '아스널', aliases: ['아스날'], sport: 'football', league: '해외축구', players: ['외데고르', '사카'] },
  { name: '첼시', short: '첼시', aliases: ['첼시FC'], sport: 'football', league: '해외축구', players: ['램파드'] },
  { name: '레알 마드리드', short: '레알', aliases: ['레알마드리드'], sport: 'football', league: '해외축구', players: ['벨링엄', '비니시우스'] },
  { name: 'FC 바르셀로나', short: '바르샤', aliases: ['바르셀로나', '바르사'], sport: 'football', league: '해외축구', players: ['메시', '야말'] },
  { name: '바이에른 뮌헨', short: '뮌헨', aliases: ['바이에른'], sport: 'football', league: '해외축구', players: ['김민재', '뮐러'] },
  { name: '파리 생제르맹', short: 'PSG', aliases: ['파리생제르맹'], sport: 'football', league: '해외축구', players: ['이강인', '음바페'] }
];

type CategorySub = '상의' | '하의' | '아우터' | '원피스' | '모자' | '가방' | '소품' | '쿠션·패브릭';

interface Product {
  key: string;
  variants: string[]; // 같은 물건을 부르는 여러 표현 (동의어·은어 포함)
  sports: Sport[];
  apparel: boolean;
  sub: CategorySub;
  methods?: string[]; // 없으면 모든 작업 가능 (의류)
}

const PRODUCTS: Product[] = [
  { key: 'uniform', variants: ['유니폼', '유니폼', '저지', '져지'], sports: ['baseball', 'football'], apparel: true, sub: '상의' },
  { key: 'replica', variants: ['레플리카', '레플', '레플리카 유니폼'], sports: ['baseball', 'football'], apparel: true, sub: '상의' },
  { key: 'authentic', variants: ['어센틱', '어센틱 유니폼', '오센틱'], sports: ['baseball', 'football'], apparel: true, sub: '상의' },
  { key: 'training', variants: ['트레이닝 자켓', '트레이닝복', '츄리닝'], sports: ['baseball', 'football'], apparel: true, sub: '아우터' },
  { key: 'windbreaker', variants: ['바람막이', '윈드브레이커'], sports: ['baseball', 'football'], apparel: true, sub: '아우터' },
  { key: 'cap', variants: ['야구모자', '볼캡', '모자'], sports: ['baseball'], apparel: false, sub: '모자', methods: ['patch', 'resize'] },
  { key: 'muffler', variants: ['머플러', '응원 머플러'], sports: ['football'], apparel: false, sub: '소품', methods: ['patch', 'cushion', 'ecobag'] }
];

interface Method {
  key: string;
  variants: string[]; // 제목에 쓰는 표현 (띄어쓰기 변형 포함)
  noun: string; // 작업 이름 (본문의 '~ 작업')
  done: string; // 상품 본문: '유니폼을 ___'
  want: string; // 요청서: '유니폼을 ___'
  compound?: (product: string) => string; // 붙여 쓴 복합어 (예: 크롭유니폼)
  sub?: CategorySub; // 결과물이 다른 분류가 되는 경우
}

const METHODS: Method[] = [
  { key: 'crop', variants: ['크롭', '크롭 리폼', '크롭 기장'], noun: '크롭', done: '크롭 기장으로 잘라 리폼했어요', want: '크롭으로 줄이고 싶어요', compound: (p) => `크롭${p}`, },
  { key: 'resize', variants: ['사이즈 수선', '사이즈수선', '줄임 수선'], noun: '사이즈 수선', done: '한 치수 줄여 수선했어요', want: '한 치수 줄이고 싶어요', },
  { key: 'length', variants: ['기장 수선', '기장수선', '기장 줄임'], noun: '기장 수선', done: '짧은 기장으로 수선했어요', want: '짧은 기장으로 줄이고 싶어요', },
  { key: 'marking', variants: ['마킹', '이름 마킹', '등번호 마킹', '마킹 작업'], noun: '마킹', done: '새 이름과 등번호로 마킹했어요', want: '마킹하고 싶어요', compound: (p) => `${p}마킹`, },
  { key: 'patch', variants: ['패치 부착', '와펜 부착', '와펜', '패치'], noun: '와펜 부착', done: '와펜으로 꾸며 리폼했어요', want: '와펜으로 꾸미고 싶어요', },
  { key: 'ecobag', variants: ['에코백 제작', '에코백', '가방 리폼'], noun: '에코백', done: '에코백으로 만들었어요', want: '에코백으로 만들고 싶어요', compound: (p) => `${p}에코백`, sub: '가방' },
  { key: 'cushion', variants: ['쿠션 커버', '쿠션커버'], noun: '쿠션 커버', done: '쿠션 커버로 만들었어요', want: '쿠션 커버로 만들고 싶어요', compound: (p) => `${p}쿠션`, sub: '쿠션·패브릭' },
  { key: 'sleeveless', variants: ['민소매', '나시 리폼', '슬리브리스'], noun: '민소매', done: '소매를 잘라 민소매로 리폼했어요', want: '민소매로 바꾸고 싶어요', compound: (p) => `${p}나시`, },
  { key: 'dress', variants: ['원피스 리폼', '원피스'], noun: '원피스', done: '원피스로 리폼했어요', want: '원피스로 만들고 싶어요', compound: (p) => `${p}원피스`, sub: '원피스' },
  { key: 'slim', variants: ['슬림핏 수선', '오버핏 줄이기', '핏 수선'], noun: '슬림핏', done: '슬림핏으로 줄였어요', want: '슬림핏으로 줄이고 싶어요', }
];

// 스포츠와 무관한 일반 리폼 글 (검색 정밀도를 볼 때 섞여 나오는 문서)
const GENERIC_PRODUCTS: { name: string; sub: CategorySub }[] = [
  { name: '데님 자켓', sub: '아우터' },
  { name: '청바지', sub: '하의' },
  { name: '니트 조끼', sub: '상의' },
  { name: '가죽 자켓', sub: '아우터' },
  { name: '셔츠', sub: '상의' },
  { name: '후드티', sub: '상의' },
  { name: '트렌치코트', sub: '아우터' }
];
const GENERIC_METHOD_KEYS = ['crop', 'length', 'resize', 'patch', 'ecobag'];

const CATEGORY_TREE: { name: string; subs: CategorySub[] }[] = [
  { name: '의류', subs: ['상의', '하의', '아우터', '원피스'] },
  { name: '잡화', subs: ['모자', '가방', '소품'] },
  { name: '홈·리빙', subs: ['쿠션·패브릭'] }
];

const SPORT_WORD: Record<Team['league'], string[]> = {
  KBO: ['야구', 'KBO', '프로야구'],
  'K리그': ['축구', 'K리그'],
  '해외축구': ['해외축구', '축구', 'EPL']
};
const SIZES = ['90', '95', '100', '105', '110', 'S', 'M', 'L', 'XL'];
const SEASONS = ['2019', '2020', '2021', '2022', '2023', '2024', '2025'];

// ─── 문서 생성 ─────────────────────────────────────────────────

interface Ctx {
  generic: boolean;
  team?: Team;
  teamName: string; // 정식 이름 또는 약칭·별칭
  product: string;
  productKey: string; // PRODUCTS의 key, 일반 글은 'generic'
  method: Method;
  methodWord: string;
  player?: string;
  sub: CategorySub;
  league?: Team['league'];
  wearable: boolean; // 결과물이 옷이라 사이즈 문장이 어울리는지
}

function makeCtx(rng: Rng): Ctx {
  if (chance(rng, 0.12)) {
    const gp = pick(rng, GENERIC_PRODUCTS);
    const methodKey = pick(rng, GENERIC_METHOD_KEYS);
    const method = METHODS.find((m) => m.key === methodKey)!;
    return {
      generic: true,
      teamName: '',
      product: gp.name,
      productKey: 'generic',
      method,
      methodWord: pick(rng, method.variants),
      sub: method.sub ?? gp.sub,
      wearable: !method.sub
    };
  }
  const team = pick(rng, TEAMS);
  const products = PRODUCTS.filter((p) => p.sports.includes(team.sport));
  const product = pick(rng, products);
  const methods = METHODS.filter((m) => !product.methods || product.methods.includes(m.key));
  const method = pick(rng, methods);
  const r = rng();
  const teamName = r < 0.55 ? team.name : r < 0.8 ? team.short : pick(rng, team.aliases.length ? team.aliases : [team.name]);
  return {
    generic: false,
    team,
    teamName,
    product: pick(rng, product.variants),
    productKey: product.key,
    method,
    methodWord: pick(rng, method.variants),
    player: product.apparel && team.players.length && (method.key === 'marking' || chance(rng, 0.25)) ? pick(rng, team.players) : undefined,
    sub: method.sub ?? product.sub,
    league: team.league,
    wearable: product.apparel && !method.sub
  };
}

/** 복합어를 붙여 쓰거나 띄어 쓴 형태 */
function compoundOrSpaced(rng: Rng, c: Ctx): string {
  if (c.method.compound && chance(rng, 0.5)) {
    return c.method.compound(c.product.replace(/\s/g, ''));
  }
  return `${c.product} ${c.methodWord}`;
}

function checkTitle(title: string): string {
  if ([...title].length > 50) throw new Error(`제목이 50자를 넘습니다: ${title}`);
  return title;
}

function itemTitle(rng: Rng, c: Ctx): string {
  if (c.generic) {
    return pick(rng, [`빈티지 ${c.product} ${c.methodWord}`, `${c.product} ${c.methodWord} 리폼 상품`, `${compoundOrSpaced(rng, c)} 판매`]);
  }
  const templates = [
    () => `${c.teamName} ${c.product} ${c.methodWord} 리폼`,
    () => `[${c.team!.short}] ${compoundOrSpaced(rng, c)}`,
    () => `${c.teamName} ${compoundOrSpaced(rng, c)} 판매`,
    () => `${c.teamName} ${c.product} 판매 (${c.methodWord} 완료)`
  ];
  if (c.player && c.method.key === 'marking') templates.push(() => `${c.team!.short} ${c.player} 마킹 ${c.product}`);
  return pick(rng, templates)();
}

function itemContent(rng: Rng, c: Ctx): string {
  const s: string[] = [];
  if (c.generic) {
    s.push(`${josa(c.product, '을/를')} ${c.method.done}.`);
  } else {
    s.push(`${pick(rng, SEASONS)} 시즌 ${c.team!.name} ${josa(c.product, '을/를')} ${c.method.done}.`);
    if (chance(rng, 0.4)) s.push(`${pick(rng, c.team!.aliases.length ? c.team!.aliases : [c.team!.short])} 팬분들께 추천드려요.`);
    if (c.player) s.push(`${c.player} 선수 마킹이 들어가 있어요.`);
  }
  if (c.wearable) {
    s.push(`사이즈는 ${pick(rng, SIZES)}이고 실측은 사진을 참고해 주세요.`);
    if (chance(rng, 0.5)) s.push(pick(rng, ['직관 갈 때 입기 좋게 핏을 맞췄어요.', '허리 라인을 살려서 핏이 예뻐요.', '원단 상태 좋고 보풀 없습니다.']));
  } else if (chance(rng, 0.5)) {
    s.push('원단 상태 좋고 보풀 없습니다.');
  }
  s.push(pick(rng, ['세탁 후 발송합니다.', '주문 후 3일 안에 보내드려요.', '교환·환불은 어렵습니다.']));
  return s.join(' ');
}

function proposalTitle(rng: Rng, c: Ctx): string {
  if (c.generic) {
    return pick(rng, [`${c.product} ${c.methodWord} 해드려요`, `${compoundOrSpaced(rng, c)} 맞춤 제작`]);
  }
  const sport = pick(rng, SPORT_WORD[c.league!]);
  return pick(rng, [
    () => `${c.team!.short} ${c.product} ${c.methodWord} 해드려요`,
    () => `${sport} ${c.product} ${c.methodWord} 전문 리폼`,
    () => `${compoundOrSpaced(rng, c)} 작업 제안`,
    () => `${c.teamName} ${c.product} ${c.methodWord} 맞춤 제작`
  ])();
}

function proposalContent(rng: Rng, c: Ctx, days: number): string {
  const s: string[] = [];
  s.push(`${c.product} ${c.method.noun} 작업을 전문으로 하는 공방입니다.`);
  if (!c.generic) {
    const who = chance(rng, 0.5) ? c.team!.name : pick(rng, SPORT_WORD[c.league!]);
    s.push(`${who} ${josa(c.product, '을/를')} 원하시는 스타일로 리폼해 드려요.`);
  }
  s.push(`작업 기간은 ${days}일 정도 걸리고, 사진으로 진행 상황을 공유해 드립니다.`);
  s.push(`원단이 상하지 않게 ${pick(rng, ['손바느질로', '공업용 미싱으로', '열처리 없이'])} 작업합니다.`);
  return s.join(' ');
}

function requestTitle(rng: Rng, c: Ctx): string {
  if (c.generic) {
    return pick(rng, [`${c.product} ${c.methodWord} 부탁드려요`, `${josa(c.product, '을/를')} ${c.method.want}`]);
  }
  const templates = [
    () => `${c.teamName} ${c.product} ${c.methodWord} 부탁드려요`,
    () => `${c.team!.short} ${josa(c.product, '을/를')} ${c.method.want}`,
    () => `${c.product} ${c.methodWord} 해주실 리폼러 구해요`,
    () => `${c.teamName} ${compoundOrSpaced(rng, c)} 요청`
  ];
  if (c.player && c.method.key === 'marking') templates.push(() => `${c.team!.short} ${c.player} ${c.product} 마킹 요청`);
  return pick(rng, templates)();
}

function requestContent(rng: Rng, c: Ctx, min: number, max: number): string {
  const s: string[] = [];
  if (c.generic) {
    s.push(`안 입는 ${josa(c.product, '이/가')} 있는데 ${c.method.want}.`);
  } else {
    s.push(`${pick(rng, SEASONS)} 시즌 ${c.team!.name} ${josa(c.product, '이/가')} 있는데 ${c.method.want}.`);
    if (c.player) {
      s.push(c.method.key === 'marking' ? `${c.player} 선수 이름으로 마킹해 주세요.` : `${c.player} 마킹은 그대로 살려 주세요.`);
    }
  }
  if (c.wearable && c.method.key !== 'resize' && chance(rng, 0.3)) s.push(`평소 ${pick(rng, SIZES)} 사이즈를 입어요.`);
  s.push(`예산은 ${min / 10000}만 원에서 ${max / 10000}만 원 사이로 생각하고 있어요.`);
  return s.join(' ');
}

function photos(prefix: string, i: number, n: number) {
  return Array.from({ length: n }, (_, k) => ({
    id: uuidFrom(prefix, 'photo', i, k),
    content: `https://example.com/seed/${prefix}/${i + 1}-${k + 1}.jpg`,
    photo_order: k
  }));
}

// ─── 생성 속성 (평가셋 정답의 근거) ──────────────────────────────

export interface DocLabel {
  type: 'ITEM' | 'PROPOSAL' | 'REQUEST';
  id: string;
  title: string;
  content: string;
  generic: boolean; // 스포츠와 무관한 일반 리폼 글
  team: string | null; // 정식 팀 이름
  league: string | null;
  product: string; // PRODUCTS의 key 또는 'generic'
  productWord: string; // 글에 쓴 표현 (예: 레플)
  method: string; // METHODS의 key
  player: string | null;
}

function labelOf(type: DocLabel['type'], id: string, title: string, content: string, c: Ctx): DocLabel {
  return {
    type,
    id,
    title,
    content,
    generic: c.generic,
    team: c.team?.name ?? null,
    league: c.league ?? null,
    product: c.productKey,
    productWord: c.product,
    method: c.method.key,
    player: c.player ?? null
  };
}

// ─── 실행 ──────────────────────────────────────────────────────

function assertLocalDatabase() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL이 없습니다.');
  const host = new URL(url).hostname;
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error(`시드는 로컬 DB에서만 실행합니다. 현재 호스트: ${host}`);
  }
}

/** 글에 쓰이는 표기 목록. 평가셋 검사(eval/validate-queries.ts)가 표기 차이를 판단할 때 씁니다. */
export function seedVocab() {
  return {
    teams: TEAMS.map((t) => ({ name: t.name, short: t.short, aliases: t.aliases, players: t.players })),
    products: PRODUCTS.map((p) => ({ key: p.key, variants: p.variants })),
    genericProducts: GENERIC_PRODUCTS.map((g) => g.name),
    methods: METHODS.map((m) => ({ key: m.key, variants: m.variants, noun: m.noun }))
  };
}

/** DB 없이 시드 데이터 전체를 만듭니다. 같은 SEED면 항상 같은 결과입니다. */
export function generateSeed() {
  const labels: DocLabel[] = [];

  // 카테고리
  const categories: Prisma.categoryCreateManyInput[] = [];
  const subId = new Map<CategorySub, string>();
  CATEGORY_TREE.forEach((major, mi) => {
    const majorId = uuidFrom('category', major.name);
    categories.push({ category_id: majorId, parent_id: null, name: major.name, depth: 1, sort_order: mi + 1 });
    major.subs.forEach((sub, si) => {
      const id = uuidFrom('category', major.name, sub);
      subId.set(sub, id);
      categories.push({ category_id: id, parent_id: majorId, name: sub, depth: 2, sort_order: si + 1 });
    });
  });

  // 리폼러: 마지막 두 명은 승인 대기·거절 상태 (권한 거절 테스트용)
  const SPECIALTIES = ['크롭', '마킹', '사이즈수선', '와펜', '에코백', '원피스', '기장수선', '민소매'];
  const SHOP_NAMES = ['실밥공방', '바늘과실', '스티치랩', '유니폼연구소', '마킹장인', '리폼하우스', '재봉틀상점', '한땀공방', '직관룩', '그라운드리폼', '덕아웃수선', '하프타임공방'];
  const owners: Prisma.ownerCreateManyInput[] = [];
  for (let i = 0; i < COUNTS.reformers; i++) {
    const rng = stream(`owner:${i}`);
    const nn = String(i + 1).padStart(2, '0');
    const team = pick(rng, TEAMS);
    const specialties = [pick(rng, SPECIALTIES), pick(rng, SPECIALTIES)].filter((v, k, a) => a.indexOf(v) === k);
    const created = dateAt(rng);
    owners.push({
      owner_id: uuidFrom('owner', i),
      email: `reformer${nn}@seed.local`,
      name: `리폼러${nn}`,
      nickname: `${SHOP_NAMES[i % SHOP_NAMES.length]}${i >= SHOP_NAMES.length ? ` ${Math.floor(i / SHOP_NAMES.length) + 1}호점` : ''}`,
      phone: `010-9000-00${nn}`,
      status: i === COUNTS.reformers - 2 ? 'PENDING' : i === COUNTS.reformers - 1 ? 'REJECTED' : 'APPROVED',
      bio: `${specialties.join('·')} 전문 리폼러입니다. ${team.name} 유니폼 작업을 많이 했어요.`,
      keywords: [...specialties, team.short, pick(rng, SPORT_WORD[team.league])],
      avg_star: round(3.5 + rng() * 1.5, 0.1),
      review_count: int(rng, 0, 80),
      trade_count: int(rng, 0, 120),
      created_at: created,
      updated_at: created,
      age_confirmed_at: created,
      terms_agreed_at: created
    });
  }
  const approvedOwnerIds = owners.filter((o) => o.status === 'APPROVED').map((o) => o.owner_id!);

  // 사용자
  const users: Prisma.userCreateManyInput[] = [];
  for (let i = 0; i < COUNTS.users; i++) {
    const rng = stream(`user:${i}`);
    const nn = String(i + 1).padStart(2, '0');
    const created = dateAt(rng);
    users.push({
      user_id: uuidFrom('user', i),
      email: `user${nn}@seed.local`,
      name: `사용자${nn}`,
      nickname: `구매자${nn}`,
      phone: `010-8000-00${nn}`,
      created_at: created,
      updated_at: created,
      age_confirmed_at: created,
      terms_agreed_at: created
    });
  }
  const userIds = users.map((u) => u.user_id!);

  // 상품 + 사진 + 옵션
  const items: Prisma.itemCreateManyInput[] = [];
  const itemPhotos: Prisma.item_photoCreateManyInput[] = [];
  const optionGroups: Prisma.option_groupCreateManyInput[] = [];
  const optionItems: Prisma.option_itemCreateManyInput[] = [];
  for (let i = 0; i < COUNTS.items; i++) {
    const rng = stream(`item:${i}`);
    const c = makeCtx(rng);
    const id = uuidFrom('item', i);
    const created = dateAt(rng);
    const reviews = chance(rng, 0.6) ? int(rng, 1, 40) : 0;
    items.push({
      item_id: id,
      title: checkTitle(itemTitle(rng, c)),
      content: itemContent(rng, c),
      price: round(25000 + rng() * 155000, 1000),
      delivery: pick(rng, [0, 3000, 3500, 4000]),
      owner_id: pick(rng, approvedOwnerIds),
      category_id: subId.get(c.sub)!,
      avg_star: reviews ? round(3.5 + rng() * 1.5, 0.1) : 0,
      review_count: reviews,
      created_at: created,
      updated_at: created
    });
    labels.push(labelOf('ITEM', id, items[items.length - 1].title!, items[items.length - 1].content!, c));
    for (const p of photos('item', i, int(rng, 1, 3))) {
      itemPhotos.push({ item_photo_id: p.id, item_id: id, content: p.content, photo_order: p.photo_order, created_at: created, updated_at: created });
    }
    // 70%는 사이즈 옵션, 그중 절반은 마킹 추가 옵션도. 나머지 30%는 옵션 없는 상품 (옵션 검증 테스트용)
    if (chance(rng, 0.7)) {
      const sizeGroup = uuidFrom('item', i, 'group', 'size');
      optionGroups.push({ option_group_id: sizeGroup, item_id: id, name: '사이즈', sort_order: 1 });
      ['S', 'M', 'L', 'XL'].forEach((size, k) =>
        optionItems.push({ option_item_id: uuidFrom('item', i, 'option', size), option_group_id: sizeGroup, name: size, extra_price: size === 'XL' ? 2000 : 0, quantity: int(rng, 1, 5), sort_order: k + 1 })
      );
      if (chance(rng, 0.5)) {
        const markGroup = uuidFrom('item', i, 'group', 'marking');
        optionGroups.push({ option_group_id: markGroup, item_id: id, name: '마킹 추가', sort_order: 2 });
        optionItems.push({ option_item_id: uuidFrom('item', i, 'option', 'no-marking'), option_group_id: markGroup, name: '없음', extra_price: 0, quantity: 99, sort_order: 1 });
        optionItems.push({ option_item_id: uuidFrom('item', i, 'option', 'marking'), option_group_id: markGroup, name: '이름+번호', extra_price: 15000, quantity: 99, sort_order: 2 });
      }
    }
  }

  // 제안서 + 사진
  const proposals: Prisma.reform_proposalCreateManyInput[] = [];
  const proposalPhotos: Prisma.reform_proposal_photoCreateManyInput[] = [];
  for (let i = 0; i < COUNTS.proposals; i++) {
    const rng = stream(`proposal:${i}`);
    const c = makeCtx(rng);
    const id = uuidFrom('proposal', i);
    const created = dateAt(rng);
    const days = int(rng, 3, 21);
    const reviews = chance(rng, 0.5) ? int(rng, 1, 30) : 0;
    proposals.push({
      reform_proposal_id: id,
      title: checkTitle(proposalTitle(rng, c)),
      content: proposalContent(rng, c, days),
      price: round(15000 + rng() * 105000, 1000),
      delivery: pick(rng, [0, 3000, 3500]),
      expected_working: days,
      owner_id: pick(rng, approvedOwnerIds),
      category_id: subId.get(c.sub)!,
      avg_star: reviews ? round(3.5 + rng() * 1.5, 0.1) : 0,
      review_count: reviews,
      created_at: created,
      updated_at: created
    });
    labels.push(labelOf('PROPOSAL', id, proposals[proposals.length - 1].title!, proposals[proposals.length - 1].content!, c));
    for (const p of photos('proposal', i, int(rng, 1, 3))) {
      proposalPhotos.push({ reform_proposal_photo_id: p.id, reform_proposal_id: id, content: p.content, photo_order: p.photo_order, created_at: created, updated_at: created });
    }
  }

  // 요청서 + 사진
  const requests: Prisma.reform_requestCreateManyInput[] = [];
  const requestPhotos: Prisma.reform_request_photoCreateManyInput[] = [];
  for (let i = 0; i < COUNTS.requests; i++) {
    const rng = stream(`request:${i}`);
    const c = makeCtx(rng);
    const id = uuidFrom('request', i);
    const created = dateAt(rng);
    const min = round(10000 + rng() * 70000, 10000);
    const max = min + round(10000 + rng() * 50000, 10000);
    requests.push({
      reform_request_id: id,
      title: checkTitle(requestTitle(rng, c)),
      content: requestContent(rng, c, min, max),
      min_budget: min,
      max_budget: max,
      due_date: new Date(created.getTime() + int(rng, 14, 60) * 86_400_000),
      user_id: pick(rng, userIds),
      category_id: subId.get(c.sub)!,
      created_at: created,
      updated_at: created
    });
    labels.push(labelOf('REQUEST', id, requests[requests.length - 1].title!, requests[requests.length - 1].content!, c));
    for (const p of photos('request', i, int(rng, 1, 3))) {
      requestPhotos.push({ reform_request_photo_id: p.id, reform_request_id: id, content: p.content, photo_order: p.photo_order, created_at: created, updated_at: created });
    }
  }

  // 지문: 상품·제안서·요청서의 ID·제목·본문·작성일 (ID 순). DB에서 다시 읽은 값과 같아야 합니다.
  const fp = <T extends Record<string, any>>(rows: T[], pk: string) =>
    [...rows]
      .sort((a, b) => (a[pk] < b[pk] ? -1 : 1))
      .map((r) => ({ [pk]: r[pk], title: r.title, content: r.content, created_at: r.created_at }));
  const fingerprint = sha256(
    JSON.stringify([fp(items, 'item_id'), fp(proposals, 'reform_proposal_id'), fp(requests, 'reform_request_id')])
  )
    .toString('hex')
    .slice(0, 16);

  return {
    categories, owners, users, items, itemPhotos, optionGroups, optionItems,
    proposals, proposalPhotos, requests, requestPhotos, labels, fingerprint
  };
}

async function main() {
  const { values: args } = parseArgs({ options: { labels: { type: 'string' }, 'dry-run': { type: 'boolean', default: false } } });
  const g = generateSeed();

  if (!args['dry-run']) {
    assertLocalDatabase();
    const prisma = new PrismaClient();
    // 기존 데이터를 모두 지우고 한 트랜잭션으로 넣습니다.
    const tables = await prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public'`;
    await prisma.$transaction(
      async (tx) => {
        if (tables.length) {
          await tx.$executeRawUnsafe(
            `TRUNCATE TABLE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`
          );
        }
        await tx.category.createMany({ data: g.categories });
        await tx.owner.createMany({ data: g.owners });
        await tx.user.createMany({ data: g.users });
        await tx.item.createMany({ data: g.items });
        await tx.item_photo.createMany({ data: g.itemPhotos });
        await tx.option_group.createMany({ data: g.optionGroups });
        await tx.option_item.createMany({ data: g.optionItems });
        await tx.reform_proposal.createMany({ data: g.proposals });
        await tx.reform_proposal_photo.createMany({ data: g.proposalPhotos });
        await tx.reform_request.createMany({ data: g.requests });
        await tx.reform_request_photo.createMany({ data: g.requestPhotos });
      },
      { timeout: 120_000 }
    );

    // DB에서 다시 읽은 지문이 생성한 데이터의 지문과 같은지 확인합니다.
    const [dbItems, dbProposals, dbRequests] = await Promise.all([
      prisma.item.findMany({ select: { item_id: true, title: true, content: true, created_at: true }, orderBy: { item_id: 'asc' } }),
      prisma.reform_proposal.findMany({ select: { reform_proposal_id: true, title: true, content: true, created_at: true }, orderBy: { reform_proposal_id: 'asc' } }),
      prisma.reform_request.findMany({ select: { reform_request_id: true, title: true, content: true, created_at: true }, orderBy: { reform_request_id: 'asc' } })
    ]);
    const dbFingerprint = sha256(JSON.stringify([dbItems, dbProposals, dbRequests])).toString('hex').slice(0, 16);
    await prisma.$disconnect();
    if (dbFingerprint !== g.fingerprint) {
      throw new Error(`DB에 들어간 데이터의 지문(${dbFingerprint})이 생성한 데이터의 지문(${g.fingerprint})과 다릅니다.`);
    }
  }

  console.log(
    JSON.stringify(
      {
        seed: SEED,
        ...(args['dry-run'] ? { dryRun: true } : {}),
        categories: g.categories.length,
        reformers: g.owners.length,
        users: g.users.length,
        items: g.items.length,
        optionGroups: g.optionGroups.length,
        proposals: g.proposals.length,
        requests: g.requests.length,
        fingerprint: g.fingerprint
      },
      null,
      2
    )
  );
  if (args.labels) {
    writeFileSync(
      args.labels,
      JSON.stringify({ seed: SEED, fingerprint: g.fingerprint, vocab: seedVocab(), docs: g.labels }, null, 1) + '\n'
    );
    console.error(`생성 속성 ${g.labels.length}건을 ${args.labels}에 저장했습니다.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
