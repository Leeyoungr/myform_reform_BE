/**
 * 측정 스크립트 공통 도구
 *
 * - API 서버(npx tsx src/app.ts)와 로컬 인프라가 떠 있어야 합니다. 측정 전에는 npm run local:setup으로 상태를 맞춥니다.
 * - 결과는 bench/results/<날짜>-<브랜치>.json 하나에 지표별 키로 모읍니다. 같은 지표를 다시 재면 덮어씁니다.
 */
import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { randomBytes } from 'crypto';
import dotenv from 'dotenv';
import { Client } from '@elastic/elasticsearch';
import { Queue } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { issueAccountToken, TokenRole } from '../scripts/issue-token.js';

dotenv.config({ quiet: true });

export const API = process.env.BENCH_API ?? `http://localhost:${process.env.PORT ?? 3001}/myform_reform/api/v1`;
export const INDEX = 'search_integration';
export const prisma = new PrismaClient();

/** 측정용 ES 클라이언트. 장애 상황에서 오래 기다리지 않도록 타임아웃을 짧게 둡니다. */
export const es = new Client({
  node: process.env.ELASTIC_NODE!,
  auth: { username: 'elastic', password: process.env.ELASTIC_PASSWORD! },
  headers: {
    accept: 'application/vnd.elasticsearch+json; compatible-with=8',
    ['content-type']: 'application/vnd.elasticsearch+json; compatible-with=8'
  },
  tls: { ca: readFileSync('certs/ca/ca.crt'), rejectUnauthorized: true },
  requestTimeout: 3000,
  maxRetries: 0
});

export type DocType = 'ITEM' | 'PROPOSAL' | 'REQUEST';
export const esId = (type: DocType, id: string) => `${type}_${id}`;

// ─── 시간·통계 ─────────────────────────────────────────────────

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const now = () => performance.now();

/** 선형 보간 백분위수 (p: 0~100) */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const rank = (p / 100) * (s.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return round(s[lo] + (s[hi] - s[lo]) * (rank - lo), 1);
}

export const median = (values: number[]) => percentile(values, 50);
export const round = (n: number, digits = 3) => Number(n.toFixed(digits));
export const mean = (values: number[]) => (values.length ? round(values.reduce((a, b) => a + b, 0) / values.length) : null);

/** 조건이 참이 될 때까지 기다립니다. 걸린 시간(ms)을 돌려주고, 시간 안에 안 되면 null */
export async function waitFor(check: () => Promise<boolean>, timeoutMs: number, intervalMs = 100): Promise<number | null> {
  const start = now();
  while (now() - start <= timeoutMs) {
    if (await check().catch(() => false)) return round(now() - start, 1);
    await sleep(intervalMs);
  }
  return null;
}

/** 측정마다 제목에 넣는 짧은 고유 문자열 */
export const runTag = () => randomBytes(3).toString('hex');

// ─── API ──────────────────────────────────────────────────────

export interface ApiResult {
  status: number; // 0이면 응답 없음 (타임아웃·연결 실패)
  ok: boolean;
  json?: any;
  error?: string;
  ms: number;
}

export async function api(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  opts: { token?: string; body?: unknown; timeoutMs?: number } = {}
): Promise<ApiResult> {
  const start = now();
  try {
    const res = await fetch(API + path, {
      method,
      headers: {
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {})
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000)
    });
    const text = await res.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: res.status, ok: res.ok, json, ms: round(now() - start, 1) };
  } catch (err: any) {
    const error = err?.name === 'TimeoutError' ? 'timeout' : String(err?.cause?.code ?? err?.message ?? err);
    return { status: 0, ok: false, error, ms: round(now() - start, 1) };
  }
}

export async function assertServerUp() {
  const res = await api('GET', `/search?type=ITEM&query=${encodeURIComponent('유니폼')}`, { timeoutMs: 5000 });
  if (res.status === 0) {
    throw new Error(`API 서버에 연결할 수 없습니다 (${API}). npx tsx src/app.ts로 먼저 띄우세요.`);
  }
}

export async function seedTokens(expiresIn = '12h'): Promise<Record<TokenRole, { id: string; token: string }>> {
  const [user, reformer] = await Promise.all([
    issueAccountToken(prisma, 'user', undefined, expiresIn),
    issueAccountToken(prisma, 'reformer', undefined, expiresIn)
  ]);
  return { user: { id: user.id, token: user.token }, reformer: { id: reformer.id, token: reformer.token } };
}

// 측정에서 쓰는 쓰기 요청 본문. 이미지는 업로드 없이 URL을 직접 넣습니다.
const CATEGORY = { major: '의류', sub: '상의' };
export const bodies = {
  item: (title: string) => ({
    title,
    content: `측정용 상품입니다. ${title}`,
    price: 30000,
    delivery: 3000,
    option: [],
    category: CATEGORY,
    imageUrls: ['https://example.com/bench/item.jpg']
  }),
  proposal: (title: string) => ({
    title,
    content: `측정용 제안서입니다. ${title}`,
    price: 40000,
    delivery: 3000,
    expected_working: 7,
    category: CATEGORY,
    imageUrls: ['https://example.com/bench/proposal.jpg']
  }),
  request: (title: string) => ({
    images: ['https://example.com/bench/request.jpg'],
    title,
    contents: `측정용 요청서입니다. ${title}`,
    minBudget: 10000,
    maxBudget: 50000,
    dueDate: new Date(Date.UTC(2026, 11, 31)).toISOString(),
    category: CATEGORY
  })
};

// ─── Elasticsearch ────────────────────────────────────────────

/** 문서들의 존재 여부와 제목. ES가 응답하지 않으면 예외 */
export async function esDocs(ids: string[]): Promise<Map<string, { found: boolean; title?: string }>> {
  const out = new Map<string, { found: boolean; title?: string }>();
  if (!ids.length) return out;
  const res = await es.mget<{ title?: string }>({ index: INDEX, ids, _source_includes: ['title'] });
  for (const doc of res.docs as any[]) {
    out.set(doc._id, { found: Boolean(doc.found), title: doc._source?.title });
  }
  return out;
}

export async function esHealthy(): Promise<boolean> {
  try {
    const h = await es.cluster.health({ wait_for_status: 'yellow', timeout: '1s' });
    return !h.timed_out;
  } catch {
    return false;
  }
}

/** ES의 모든 문서 ID와 제목 */
export async function esAllDocs(): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  let after: any[] | undefined;
  for (;;) {
    const res = await es.search<{ title?: string }>({
      index: INDEX,
      size: 1000,
      _source: ['title'],
      sort: [{ type: 'asc' }, { id: 'asc' }],
      ...(after ? { search_after: after } : {}),
      query: { match_all: {} }
    });
    const hits = res.hits.hits;
    for (const h of hits) out.set(h._id!, h._source?.title ?? null);
    if (hits.length < 1000) break;
    after = hits[hits.length - 1].sort as any[];
  }
  return out;
}

/** DB의 상품·제안서·요청서 전체 (ES 문서 ID 기준) */
export async function dbAllDocs(): Promise<Map<string, string | null>> {
  const [items, proposals, requests] = await Promise.all([
    prisma.item.findMany({ select: { item_id: true, title: true } }),
    prisma.reform_proposal.findMany({ select: { reform_proposal_id: true, title: true } }),
    prisma.reform_request.findMany({ select: { reform_request_id: true, title: true } })
  ]);
  const out = new Map<string, string | null>();
  items.forEach((r) => out.set(esId('ITEM', r.item_id), r.title));
  proposals.forEach((r) => out.set(esId('PROPOSAL', r.reform_proposal_id), r.title));
  requests.forEach((r) => out.set(esId('REQUEST', r.reform_request_id), r.title));
  return out;
}

/** DB와 ES 비교: ES에 없는 행, 제목이 다른 문서, DB에 없는 ES 문서 */
export async function compareDbEs() {
  const [db, idx] = await Promise.all([dbAllDocs(), esAllDocs()]);
  let missingInEs = 0;
  let titleMismatch = 0;
  for (const [id, title] of db) {
    if (!idx.has(id)) missingInEs++;
    else if (idx.get(id) !== title) titleMismatch++;
  }
  let orphanInEs = 0;
  for (const id of idx.keys()) if (!db.has(id)) orphanInEs++;
  return { db: db.size, es: idx.size, missingInEs, titleMismatch, orphanInEs, total: missingInEs + titleMismatch + orphanInEs };
}

// ─── BullMQ ───────────────────────────────────────────────────

/** 색인 작업 큐를 읽기 전용으로 엽니다 (작업 시각·상태 확인용). 다 쓰면 close() 하세요. */
export function openSearchQueue() {
  return new Queue('search-sync-queue', {
    connection: {
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT ?? 6379),
      password: process.env.REDIS_PASSWORD
    }
  });
}

/** since(ms, epoch) 이후에 등록된 색인 작업의 대상 문서 ID 집합 */
export async function enqueuedDocIdsSince(since: number): Promise<Set<string>> {
  const queue = openSearchQueue();
  try {
    const jobs = await queue.getJobs(['waiting', 'active', 'delayed', 'completed', 'failed', 'prioritized'], 0, -1);
    return new Set(jobs.filter((j) => j && j.timestamp >= since && j.data?.id).map((j) => `${j.data.type}_${j.data.id}`));
  } finally {
    await queue.close();
  }
}

// ─── Docker ───────────────────────────────────────────────────

export function docker(...args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8' }).trim();
}

// ─── 결과 저장 ─────────────────────────────────────────────────

export function runInfo() {
  const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8' }).trim();
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
  const branch = process.env.BENCH_LABEL ?? git('rev-parse', '--abbrev-ref', 'HEAD').replace(/\//g, '-');
  const commit = git('rev-parse', '--short', 'HEAD');
  const dirty = git('status', '--porcelain', '--', 'src', 'prisma').length > 0;
  return { date, branch, commit, dirtySrc: dirty };
}

export function resultPath() {
  const { date, branch } = runInfo();
  return `bench/results/${date}-${branch}.json`;
}

export function saveResult(metric: string, data: unknown) {
  mkdirSync('bench/results', { recursive: true });
  const path = resultPath();
  const current = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  current.meta = { ...runInfo(), updatedAt: new Date().toISOString() };
  current[metric] = { measuredAt: new Date().toISOString(), commit: runInfo().commit, ...(data as object) };
  writeFileSync(path, JSON.stringify(current, null, 2) + '\n');
  console.log(`\n→ ${path} 의 ${metric}에 저장했습니다.`);
}

export async function closeAll() {
  await prisma.$disconnect();
  await es.close();
}
