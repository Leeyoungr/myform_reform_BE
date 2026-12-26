/** 로그에 전화번호와 인증 코드가 남지 않는지 */
import type { AddressInfo } from 'net';
import express from 'express';

const redisClient = { get: jest.fn(), time: jest.fn(), eval: jest.fn() };
const send = jest.fn();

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

import { requestLog } from '../../src/middleware/requestLog';
import { AuthService } from '../../src/routes/auth/auth.service';

const PHONE = '01012345678';
let logs: string;

beforeEach(() => {
  logs = '';
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const)
    jest.spyOn(console, level).mockImplementation((...args) => {
      logs += args.map(String).join(' ') + '\n';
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
    await new Promise((r) => server.close(r));
  }

  const output = lines.join('');
  expect(output).not.toContain('secret-code');
  expect(output).toContain('/auth/kakao/callback?code=***&state=user');
  expect(output).toContain('/search?query=a&type=ITEM');
});
