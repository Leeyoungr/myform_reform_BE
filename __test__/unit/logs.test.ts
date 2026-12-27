/** 로그에 전화번호, 인증 코드, 회원 정보가 남지 않는지 */
import type { AddressInfo } from 'net';
import { inspect } from 'util';
import express from 'express';

const redisClient = { get: jest.fn(), time: jest.fn(), eval: jest.fn() };
const send = jest.fn();
const { OAuth2 } = jest.requireActual('oauth'); // 카카오 통신

jest.mock('solapi', () => ({
  SolapiMessageService: jest.fn(() => ({ send }))
}));
jest.mock('../../src/config/redis', () => ({
  redisClient,
  REDIS_KEYS: {
    AUTH_CODE: (v: string) => `auth:${v}`,
    BLOCK: (v: string) => `block:${v}`
  }
}));
jest.mock('../../src/config/prisma.config', () => ({ prisma: {} }));
jest.mock('../../src/routes/users/users.repository', () => ({
  UsersRepository: jest.fn()
}));
jest.mock('../../src/routes/auth/auth.repository', () => ({
  AuthRepository: jest.fn()
}));

process.env.KAKAO_CLIENT_ID = 'unit-client';
process.env.FRONTEND_BASE_URL = 'http://front.test';

import { AuthController } from '../../src/routes/auth/auth.controller';
import { requestLog } from '../../src/middleware/requestLog';
import { AuthService } from '../../src/routes/auth/auth.service';

const PHONE = '01012345678';
let logs: string;

beforeEach(() => {
  logs = '';
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const)
    jest.spyOn(console, level).mockImplementation((...args) => {
      logs += args.map((arg) => inspect(arg, { depth: null })).join(' ') + '\n';
    });
  redisClient.get.mockResolvedValue(null);
  redisClient.time.mockResolvedValue(['1000', '0']);
  redisClient.eval.mockReset().mockResolvedValue(1);
  send.mockReset().mockResolvedValue({});
});
afterEach(() => jest.restoreAllMocks());

// 문자로 보낸 인증 코드
const sentCode = () => /\[(\d{6})\]/.exec(send.mock.calls[0][0].text)![1];

describe('문자 인증 코드 발송', () => {
  test('성공', async () => {
    await new AuthService().sendSms(PHONE);
    expect(logs).toContain('[SMS]');
    expect(logs).not.toContain(PHONE);
    expect(logs).not.toContain(sentCode());
  });

  test('실패: 저장한 코드도 삭제', async () => {
    send.mockRejectedValue(new Error('잔액 부족'));
    await expect(new AuthService().sendSms(PHONE)).rejects.toThrow();
    expect(redisClient.eval.mock.calls[1][1].arguments[1]).toBe(
      JSON.stringify([['DEL', `auth:${PHONE}`]])
    );
    expect(logs).toContain('[SMS]');
    expect(logs).not.toContain(PHONE);
    expect(logs).not.toContain(sentCode());
  });
});

describe('카카오 로그인 실패 로그', () => {
  const CODE = 'kakao-secret-code';
  const EMAIL = 'member@example.com';
  type Callback = (error: unknown, ...rest: unknown[]) => void;

  async function login() {
    const app = express();
    app.use((req) => new AuthController().kakaoCallback(req));
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    try {
      const res = await fetch(`http://localhost:${port}/?code=${CODE}`, {
        redirect: 'manual'
      });
      return res.headers.get('location');
    } finally {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  }
  const tokenResult = (...result: [unknown, ...unknown[]]) =>
    jest
      .spyOn(OAuth2.prototype, 'getOAuthAccessToken')
      .mockImplementation(((_code: string, _params: object, done: Callback) =>
        done(...result)) as any);

  test('KOE320: 오류 종류만 남고 인증 코드는 없음', async () => {
    tokenResult({
      statusCode: 400,
      data: JSON.stringify({
        error: 'invalid_grant',
        error_description: `authorization code not found for code=${CODE}`,
        error_code: 'KOE320'
      })
    });
    expect(await login()).toBe(
      'http://front.test/login/callback?error=invalid_grant&status=500'
    );
    expect(logs).toContain('[Kakao]');
    expect(logs).toContain('invalid_grant');
    expect(logs).not.toContain(CODE);
  });

  test('해석할 수 없는 응답: 응답 원문 없음', async () => {
    tokenResult({ statusCode: 502, data: `bad gateway code=${CODE}` });
    await login();
    expect(logs).toContain('502');
    expect(logs).not.toContain(CODE);
  });

  test('깨진 회원 정보: 이메일 없음, 오류 위치는 남음', async () => {
    tokenResult(null, 'access', 'refresh', {});
    jest
      .spyOn(OAuth2.prototype, 'get')
      .mockImplementation(((_url: string, _token: string, done: Callback) =>
        done(null, EMAIL)) as any);
    await login();
    expect(logs).toContain('SyntaxError');
    expect(logs).toMatch(/at .*passport-kakao/);
    expect(logs).not.toContain('member@');
  });
});

test('요청 로그: 카카오 인증 코드만 가림', async () => {
  const lines: string[] = [];
  jest.spyOn(process.stdout, 'write').mockImplementation((line) => {
    lines.push(String(line));
    return true;
  });
  const app = express();
  app.use(requestLog);
  app.use((_req, res) => void res.end());
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  try {
    await fetch(
      `http://localhost:${port}/auth/kakao/callback?code=secret-code&state=user`
    );
    await fetch(`http://localhost:${port}/search?query=a&type=ITEM`);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }

  const output = lines.join('');
  expect(output).not.toContain('secret-code');
  expect(output).toContain('/auth/kakao/callback?code=***&state=user');
  expect(output).toContain('/search?query=a&type=ITEM');
});
