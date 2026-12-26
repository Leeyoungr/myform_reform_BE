/**
 * 오류 응답 통합 테스트 (실제 서버 프로세스에 HTTP 요청)
 * PostgreSQL·Redis·ES 필요 (npm run local:setup), API 서버는 끄고 실행
 */
import { ChildProcess, spawn } from 'child_process';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import { TcpProxy } from './tcpProxy';

jest.setTimeout(60_000);
dotenv.config({ quiet: true });

const PORT = 3105;
const BASE = `http://localhost:${PORT}/myform_reform/api/v1`;
const TAG = `오류응답${Date.now().toString(36)}`;
const MISSING_ID = '00000000-0000-4000-8000-000000000000';
const LEAK =
  /prisma|invocation|node_modules|\/Users\/|\/app\/|\.[jt]s:\d|SELECT |INSERT |UPDATE |DELETE FROM/i;

const prisma = new PrismaClient();
// 서버의 Redis 연결만 프록시 경유
const redis = new TcpProxy(
  new URL(
    `redis://${process.env.REDIS_HOST || 'localhost'}:${process.env.REDIS_PORT || 6379}`
  )
);
let server: ChildProcess;
let userId: string;
let user: string;
let other: string;
let owner: string;
let item: { item_id: string; title: string | null };
let optionItemIds: string[];

let seq = 0;
const sign = (payload: object) =>
  jwt.sign({ ...payload, seq: ++seq }, process.env.JWT_SECRET!, {
    expiresIn: '1h'
  });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64');

async function api(
  method: string,
  path: string,
  token?: string,
  body?: unknown
) {
  const started = Date.now();
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(body !== undefined && { 'content-type': 'application/json' })
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000)
  });
  const text = await res.text();
  // 모든 오류 응답 공통 확인
  if (!res.ok) expect(text).not.toMatch(LEAK);
  return {
    status: res.status,
    json: JSON.parse(text),
    ms: Date.now() - started
  };
}

const requestBody = (title: string) => ({
  images: ['https://example.com/a.jpg'],
  title,
  contents: '통합 테스트',
  minBudget: 1000,
  maxBudget: 2000,
  dueDate: new Date().toISOString(),
  category: { major: '의류', sub: '상의' }
});
const addRequest = async () => {
  const title = `${TAG}-${++seq}`;
  const res = await api('POST', '/reform/request', user, requestBody(title));
  expect(res.status).toBe(200);
  return res.json.success as string;
};
const requestExists = async (id: string) =>
  (await prisma.reform_request.count({ where: { reform_request_id: id } })) > 0;
const removeRequest = (id: string, token?: string) =>
  api('DELETE', `/reform/request/${id}`, token);
const search = (params: Record<string, string>, token?: string) =>
  api(
    'GET',
    `/search?${new URLSearchParams({ type: 'REQUEST', query: '유니폼', ...params })}`,
    token
  );

// 로그인이 되는지로 Redis 재연결 확인
async function waitLogin() {
  const end = Date.now() + 15_000;
  while (Date.now() < end) {
    if ((await api('GET', '/cart', user)).status === 200) return;
    await sleep(100);
  }
  throw new Error('Redis 복구 뒤에도 로그인 확인 실패');
}

beforeAll(async () => {
  await redis.start();
  server = spawn(process.execPath, ['--import', 'tsx', 'src/app.ts'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      REDIS_HOST: 'localhost',
      REDIS_PORT: String(redis.port)
    },
    stdio: 'ignore'
  });

  const [first, second] = await prisma.user.findMany({ take: 2 });
  userId = first.user_id;
  user = sign({ id: userId, role: 'user' });
  other = sign({ id: second.user_id, role: 'user' });

  const found = await prisma.item.findFirstOrThrow({
    where: { option_group: { some: {} } },
    include: { option_group: { include: { option_item: true } } }
  });
  item = found;
  optionItemIds = found.option_group.map(
    (g) => g.option_item[0].option_item_id
  );
  owner = sign({
    id: found.owner_id,
    role: 'reformer',
    auth_status: 'APPROVED'
  });

  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    if (
      await fetch(`${BASE}/`).then(
        (r) => r.ok,
        () => false
      )
    )
      return;
    await sleep(200);
  }
  throw new Error('서버가 켜지지 않음');
}, 60_000);

afterAll(async () => {
  const where = { title: { startsWith: TAG } };
  const rows = await prisma.reform_request.findMany({ where });
  const ids = rows.map((r) => r.reform_request_id);
  await prisma.reform_request_photo.deleteMany({
    where: { reform_request_id: { in: ids } }
  });
  await prisma.reform_request.deleteMany({ where });
  await prisma.$disconnect();
  const closed = new Promise((r) => server.once('exit', r));
  server.kill('SIGKILL');
  await closed;
  await redis.stop();
});

describe('요청서 삭제·상세', () => {
  test('삭제: 401, 403, 404, 400, 글은 그대로', async () => {
    const id = await addRequest();
    expect((await removeRequest(id)).status).toBe(401);
    expect((await removeRequest(id, 'broken')).status).toBe(401);
    expect((await removeRequest(id, other)).status).toBe(403);
    expect((await removeRequest(MISSING_ID, user)).status).toBe(404);
    expect((await removeRequest('abc', user)).status).toBe(400);
    expect(await requestExists(id)).toBe(true);
  });

  test('본인 글 삭제 200, 다시 삭제하면 404', async () => {
    const id = await addRequest();
    expect((await removeRequest(id, user)).status).toBe(200);
    expect(await requestExists(id)).toBe(false);
    expect((await removeRequest(id, user)).status).toBe(404);
  });

  test('상세: 200, 404, 400', async () => {
    const id = await addRequest();
    const detail = (value: string, token?: string) =>
      api('GET', `/reform/request/${value}`, token);
    expect((await detail(id)).status).toBe(200);
    for (const token of [undefined, user]) {
      expect((await detail(MISSING_ID, token)).status).toBe(404);
      expect((await detail('abc', token)).status).toBe(400);
    }
  });
});

describe('다른 API의 잘못된 ID', () => {
  test('500이 아니고 내부 정보도 없음', async () => {
    for (const [method, path, token, body] of [
      ['GET', '/reform/proposal/abc'],
      ['POST', '/cart/abc', user, { quantity: 1, optionItemIds }],
      ['PATCH', '/cart/abc/inc', user]
    ] as [string, string, string?, unknown?][]) {
      const { status } = await api(method, path, token, body);
      expect([path, status < 500]).toEqual([path, true]);
    }
  });
});

describe('검색 커서', () => {
  test.each([
    ['빈 값', ''],
    ['깨진 base64', '%%%'],
    ['null', encode(null)],
    ['짧은 배열', encode([1, 2])],
    ['긴 배열', encode([1, 2, 'a', 'b'])],
    ['타입이 다름', encode(['1', 2, 'a'])],
    ['날짜가 될 수 없는 숫자', encode([1, 1.5, 'a'])],
    ['범위를 넘는 숫자', encode([1, 1e300, 'a'])]
  ])('%s: 400', async (_name, cursor) => {
    expect((await search({ cursor })).status).toBe(400);
  });

  test('정상 커서: 겹치지 않는 다음 페이지', async () => {
    const first = (await search({})).json.success;
    expect(first.hasNextPage).toBe(true);
    const next = await search({ cursor: first.nextCursor });
    expect(next.status).toBe(200);
    const seen = new Set(first.results.map((r: any) => r.id));
    expect(next.json.success.results.length).toBeGreaterThan(0);
    expect(next.json.success.results.some((r: any) => seen.has(r.id))).toBe(
      false
    );
  });
});

describe('Redis 장애', () => {
  // 삭제·등록·상품 수정·장바구니
  const writes = (id: string, title: string) => [
    () => removeRequest(id, user),
    () => api('POST', '/reform/request', user, requestBody(title)),
    () => api('PATCH', `/profile/item/${item.item_id}`, owner, { title }),
    () =>
      api('POST', `/cart/${item.item_id}`, user, { quantity: 1, optionItemIds })
  ];
  const cartTotal = async () =>
    (
      await prisma.cart.aggregate({
        where: { user_id: userId },
        _sum: { quantity: true }
      })
    )._sum.quantity;

  async function expectRejected(breakRedis: () => unknown) {
    const id = await addRequest();
    const title = `${TAG}-거절-${++seq}`;
    const cartBefore = await cartTotal();

    await breakRedis();
    try {
      for (const write of writes(id, title)) {
        const res = await write();
        expect(res.status).toBe(503);
        expect(res.ms).toBeLessThan(2000);
      }
      for (const token of [undefined, user]) {
        expect((await search({}, token)).status).toBe(200);
        expect((await api('GET', `/reform/request/${id}`, token)).status).toBe(
          200
        );
      }
    } finally {
      await redis.stop();
      redis.thaw();
      await redis.start();
    }

    // 밀린 요청이 실행될 시간
    await waitLogin();
    await sleep(10_000);
    expect(await requestExists(id)).toBe(true);
    expect(await prisma.reform_request.count({ where: { title } })).toBe(0);
    expect(
      (await prisma.item.findUnique({ where: { item_id: item.item_id } }))
        ?.title
    ).toBe(item.title);
    expect(await cartTotal()).toBe(cartBefore);
    return id;
  }

  test('꺼짐: 2초 안에 503, 복구 뒤 실행 안 됨, 재시작 없이 삭제 가능', async () => {
    const loggedOut = sign({ id: userId, role: 'user' });
    expect((await api('POST', '/auth/logout', loggedOut)).status).toBe(200);

    const id = await expectRejected(() => redis.stop());

    expect((await removeRequest(id, loggedOut)).status).toBe(401);
    expect((await removeRequest(id, user)).status).toBe(200);
    expect(await requestExists(id)).toBe(false);
  });

  test('무응답: 2초 안에 503, 복구 뒤 실행 안 됨', async () => {
    await expectRejected(() => redis.freeze());
  });
});
