/**
 * Redis 장애 중 토큰 재발급·문자 인증 통합 테스트
 * PostgreSQL·Redis·ES 필요 (npm run local:setup), API 서버는 끄고 실행
 */
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { createClient } from 'redis';
import { redisClientOptions } from '../../src/config/redis.options';
import { api, signToken, sleep, startServer } from './apiServer';
import { TcpProxy } from './tcpProxy';

jest.setTimeout(60_000);
dotenv.config({ quiet: true });

const redisClient = createClient(redisClientOptions);
jest.mock('../../src/config/redis', () => ({
  get redisClient() {
    return redisClient;
  }
}));

import { writeRedis } from '../../src/config/redis.command';

const PHONE = `010${String(Date.now()).slice(-8)}`;
const CODE = '123456';
const PAUSE_MS = 3000;
const TEST_KEY = 'test:late-write';

const prisma = new PrismaClient();
const proxy = new TcpProxy(new URL(redisClientOptions.url));
let stopServer: (() => Promise<void>) | undefined;
let userId: string;
let refreshToken: string;

const reissue = (token = refreshToken) =>
  api('POST', '/auth/reissue/accessToken', undefined, undefined, {
    cookie: `refreshToken=${token}`
  });
const verify = (code = CODE) =>
  api('POST', '/auth/sms/verify', undefined, { phoneNumber: PHONE, code });
// 모든 명령을 멈췄다가 나중에 실행
const pause = () =>
  redisClient.sendCommand(['CLIENT', 'PAUSE', String(PAUSE_MS), 'ALL']);

beforeAll(async () => {
  await redisClient.connect();
  await proxy.start();
  stopServer = await startServer({
    REDIS_HOST: 'localhost',
    REDIS_PORT: String(proxy.port)
  });
  userId = (await prisma.user.findFirstOrThrow()).user_id;
});

beforeEach(async () => {
  refreshToken = signToken({ id: userId, role: 'user' });
  await redisClient.set(`refreshToken:${userId}`, refreshToken, { EX: 600 });
  await redisClient.set(
    `auth:${PHONE}`,
    JSON.stringify({ code: CODE, attempts: 0 }),
    { EX: 600 }
  );
  await redisClient.del(`verified:${PHONE}`);
});

afterAll(async () => {
  await redisClient.del([
    `refreshToken:${userId}`,
    `auth:${PHONE}`,
    `verified:${PHONE}`,
    TEST_KEY
  ]);
  await stopServer?.();
  await proxy.stop();
  await redisClient.close();
  await prisma.$disconnect();
});

async function expectStillUsable() {
  expect(await redisClient.get(`refreshToken:${userId}`)).toBe(refreshToken);
  expect(await redisClient.get(`verified:${PHONE}`)).toBeNull();

  const res = await reissue();
  expect(res.status).toBe(200);
  expect(res.cookie).toMatch(/^refreshToken=ey/);
  expect((await verify()).status).toBe(200);
  expect(await redisClient.get(`verified:${PHONE}`)).toBe('true');
  expect(await redisClient.get(`auth:${PHONE}`)).toBeNull();
}

async function expectUnavailable() {
  for (const run of [reissue, verify]) {
    const res = await run();
    expect(res.status).toBe(503);
    expect(res.ms).toBeLessThan(2000);
  }
}

test('무응답: 2초 안에 503, 복구 뒤 기존 토큰과 인증 코드 사용 가능', async () => {
  await pause();
  await Promise.all([
    reissue().then((res) => {
      expect(res.status).toBe(503);
      expect(res.ms).toBeLessThan(2000);
    }),
    verify().then((res) => {
      expect(res.status).toBe(503);
      expect(res.ms).toBeLessThan(2000);
    })
  ]);
  await sleep(PAUSE_MS);
  await expectStillUsable();
});

test('꺼짐: 503, 복구 뒤 기존 토큰과 인증 코드 사용 가능', async () => {
  await proxy.stop();
  try {
    await expectUnavailable();
  } finally {
    await proxy.start();
  }
  const end = Date.now() + 15_000;
  while (Date.now() < end) {
    const { json } = await api('GET', '/health').catch(() => ({ json: null }));
    if (json?.success?.services.redis.status === 'up') break;
    await sleep(200);
  }
  await expectStillUsable();
});

test('보낸 뒤 멈춘 저장 명령은 복구돼도 실행 안 됨', async () => {
  await redisClient.set(TEST_KEY, '이전');
  const time = redisClient.time.bind(redisClient);
  jest.spyOn(console, 'error').mockImplementation();
  // 시각 확인 직후 멈춤
  jest.spyOn(redisClient, 'time').mockImplementationOnce((async () => {
    const now = await time();
    await pause();
    return now;
  }) as any);

  await expect(writeRedis(['SET', TEST_KEY, '늦음'])).rejects.toMatchObject({
    status: 503
  });
  await sleep(PAUSE_MS);
  expect(await redisClient.get(TEST_KEY)).toBe('이전');

  await writeRedis(['SET', TEST_KEY, '제때']);
  expect(await redisClient.get(TEST_KEY)).toBe('제때');
});

test('틀린 코드 5번이면 차단, 남은 시간 유지', async () => {
  for (let i = 0; i < 4; i++) expect((await verify('000000')).status).toBe(400);
  expect(await redisClient.ttl(`auth:${PHONE}`)).toBeGreaterThan(0);
  expect((await verify('000000')).status).toBe(429);
  expect((await verify()).status).toBe(429);
  await redisClient.del(`block:${PHONE}`);
});
