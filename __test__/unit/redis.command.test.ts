/** Redis 장애 중 토큰 재발급·문자 인증 */
import jwt from 'jsonwebtoken';

const redisClient = { get: jest.fn(), time: jest.fn(), eval: jest.fn() };
const findUserById = jest.fn();

jest.mock('../../src/config/redis', () => ({
  redisClient,
  REDIS_KEYS: {
    AUTH_CODE: (v: string) => `auth:${v}`,
    VERIFIED: (v: string) => `verified:${v}`,
    BLOCK: (v: string) => `block:${v}`,
    REFRESH_TOKEN: (v: string) => `refreshToken:${v}`,
    BLACKLIST: (v: string) => `blacklist:${v}`
  }
}));
jest.mock('../../src/config/prisma.config', () => ({ prisma: {} }));
jest.mock('../../src/routes/users/users.repository', () => ({
  UsersRepository: jest.fn(() => ({ findUserById }))
}));
jest.mock('../../src/routes/auth/auth.repository', () => ({
  AuthRepository: jest.fn()
}));

import { AuthService } from '../../src/routes/auth/auth.service';

process.env.JWT_SECRET = 'unit-secret';
const PHONE = '01012345678';
const CODE = '123456';
const token = jwt.sign({ id: 'u1', role: 'user' }, 'unit-secret');
const auth = new AuthService();
const hang = () => new Promise(() => {});

const reissue = () => auth.reissueAccessToken({ refreshToken: token });
const verify = (code = CODE) => auth.verifySms(PHONE, code);
const written = () =>
  redisClient.eval.mock.calls.flatMap(([, options]) =>
    JSON.parse(options.arguments[1])
  );

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation();
  jest.spyOn(console, 'log').mockImplementation();
  findUserById.mockResolvedValue({ id: 'u1', role: 'user' });
  redisClient.get.mockImplementation(async (key: string) => {
    if (key.startsWith('refreshToken:')) return token;
    if (key.startsWith('auth:'))
      return JSON.stringify({ code: CODE, attempts: 0 });
    return null;
  });
  redisClient.time.mockResolvedValue(['1000', '500000']);
  redisClient.eval.mockResolvedValue(1);
});
afterEach(() => jest.useRealTimers());

const flows: [string, () => Promise<unknown>][] = [
  ['재발급', reissue],
  ['문자 인증', verify],
  ['틀린 인증 코드', () => verify('000000')],
  ['로그아웃', () => auth.logout('u1', token)]
];

test('정상: 토큰 저장, 인증 완료 저장과 코드 삭제를 한 번에', async () => {
  const { refreshToken } = await reissue();
  expect(written()).toEqual([
    ['SET', 'refreshToken:u1', refreshToken, 'EX', '1209600']
  ]);
  redisClient.eval.mockClear();

  await expect(verify()).resolves.toBe(true);
  expect(redisClient.eval).toHaveBeenCalledTimes(1);
  expect(written()).toEqual([
    ['SET', `verified:${PHONE}`, 'true', 'EX', '1200'],
    ['DEL', `auth:${PHONE}`]
  ]);
});

test('마감 시각은 Redis 시계 기준, 응답 제한 시간보다 빠름', async () => {
  await reissue();
  const deadline = Number(
    redisClient.eval.mock.calls[0][1].arguments[0] as string
  );
  expect(deadline).toBeGreaterThan(1_000_500);
  expect(deadline).toBeLessThan(1_000_500 + 1000);
});

describe.each(['get', 'time', 'eval'] as const)('%s 장애', (command) => {
  const cases = flows.filter(
    ([name]) => command !== 'get' || name !== '로그아웃'
  );

  test.each(cases)('%s: 꺼짐 503', async (_name, run) => {
    redisClient[command].mockRejectedValue(new Error('offline'));
    await expect(run()).rejects.toMatchObject({ status: 503 });
  });

  test.each(cases)(
    '%s: 무응답 2초 안에 503, 이후 저장 없음',
    async (_n, run) => {
      let reply!: (value: unknown) => void;
      redisClient[command].mockReturnValue(new Promise((r) => (reply = r)));
      jest.useFakeTimers({ doNotFake: ['nextTick'] });
      const failed = jest.fn();
      const result = run().catch(failed);
      await jest.advanceTimersByTimeAsync(1999);
      jest.useRealTimers();
      expect(failed).toHaveBeenCalledWith(
        expect.objectContaining({ status: 503 })
      );
      await result;

      const writes = redisClient.eval.mock.calls.length;
      reply(command === 'get' ? token : ['1000', '0']);
      await new Promise((r) => setTimeout(r, 20));
      expect(redisClient.eval).toHaveBeenCalledTimes(writes);
    }
  );
});

test('마감이 지나 버려진 저장은 503', async () => {
  redisClient.eval.mockResolvedValue(0);
  await expect(reissue()).rejects.toMatchObject({ status: 503 });
});

test('무응답이 이어져도 문자 발송 안 함', async () => {
  redisClient.time.mockImplementation(hang);
  jest.useFakeTimers({ doNotFake: ['nextTick'] });
  const failed = jest.fn();
  const result = auth.sendSms(PHONE).catch(failed);
  await jest.advanceTimersByTimeAsync(1999);
  await result;
  expect(failed).toHaveBeenCalledWith(expect.objectContaining({ status: 503 }));
});
