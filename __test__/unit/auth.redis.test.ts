/** 로그인 확인 중 Redis 장애 */
import net from 'net';
import jwt from 'jsonwebtoken';
import { createClient } from 'redis';
import { redisClientOptions } from '../../src/config/redis.options';

const redisClient = { get: jest.fn() };
jest.mock('../../src/config/redis', () => ({
  redisClient,
  REDIS_KEYS: { BLACKLIST: (token: string) => `blacklist:${token}` }
}));

import { expressAuthentication } from '../../src/routes/auth/authHandler';

process.env.JWT_SECRET = 'unit-secret';
const token = jwt.sign({ id: 'u1', role: 'user' }, 'unit-secret');
const authenticate = (name: string, value?: string) =>
  expressAuthentication(
    { headers: { authorization: value && `Bearer ${value}` } } as any,
    name
  );

beforeEach(() => {
  redisClient.get.mockReset();
  jest.spyOn(console, 'error').mockImplementation();
});

describe('로그인 확인', () => {
  test('정상 토큰은 통과', async () => {
    redisClient.get.mockResolvedValue(null);
    await expect(authenticate('jwt', token)).resolves.toMatchObject({
      id: 'u1'
    });
  });

  test('로그아웃한 토큰은 401', async () => {
    redisClient.get.mockResolvedValue('true');
    await expect(authenticate('jwt', token)).rejects.toMatchObject({
      status: 401
    });
  });

  test('Redis 조회 실패는 503', async () => {
    redisClient.get.mockRejectedValue(new Error('offline'));
    await expect(authenticate('jwt', token)).rejects.toMatchObject({
      status: 503
    });
  });

  test('Redis 무응답은 2초 안에 503, 늦은 응답이 와도 통과 안 함', async () => {
    let reply!: (value: null) => void;
    redisClient.get.mockReturnValue(new Promise((r) => (reply = r)));
    jest.useFakeTimers();
    const passed = jest.fn();
    const failed = jest.fn();
    const result = authenticate('jwt', token).then(passed, failed);
    await jest.advanceTimersByTimeAsync(1999);
    jest.useRealTimers();
    expect(failed).toHaveBeenCalledWith(
      expect.objectContaining({ status: 503 })
    );
    reply(null);
    await result;
    await new Promise((r) => setTimeout(r, 20));
    expect(passed).not.toHaveBeenCalled();
  });

  test('토큰이 없으면 Redis와 관계없이 401', async () => {
    redisClient.get.mockRejectedValue(new Error('offline'));
    await expect(authenticate('jwt')).rejects.toMatchObject({ status: 401 });
  });

  test('선택 로그인은 Redis와 관계없이 통과', async () => {
    redisClient.get.mockRejectedValue(new Error('offline'));
    await expect(authenticate('jwt_optional', token)).resolves.toMatchObject({
      id: 'u1'
    });
    await expect(authenticate('jwt_optional')).resolves.toBeNull();
  });
});

// 받은 명령만 기록하는 가짜 Redis
class FakeRedis {
  commands: string[] = [];
  private sockets = new Set<net.Socket>();
  private server?: net.Server;
  port = 0;

  async start() {
    this.server = net.createServer((socket) => {
      this.sockets.add(socket);
      socket.on('error', () => socket.destroy());
      socket.on('close', () => this.sockets.delete(socket));
      socket.on('data', (data) => {
        const lines = data.toString().split('\r\n');
        lines.forEach((line, i) => {
          if (!/^\*\d+$/.test(line)) return;
          this.commands.push(lines[i + 2]);
          socket.write(lines[i + 2] === 'GET' ? '$-1\r\n' : '+OK\r\n');
        });
      });
    });
    await new Promise<void>((r) =>
      this.server!.listen(this.port, '127.0.0.1', r)
    );
    this.port = (this.server.address() as net.AddressInfo).port;
  }

  async stop() {
    this.sockets.forEach((socket) => socket.destroy());
    await new Promise((r) => this.server!.close(r));
  }
}

describe('Redis 연결 설정', () => {
  test('끊긴 동안의 명령은 바로 실패하고 복구 뒤에도 실행 안 됨', async () => {
    const redis = new FakeRedis();
    await redis.start();
    const client = createClient({
      ...redisClientOptions,
      url: `redis://127.0.0.1:${redis.port}`
    });
    client.on('error', () => {});
    await client.connect();
    try {
      await expect(client.get('a')).resolves.toBeNull();

      const offline = new Promise((r) => client.once('reconnecting', r));
      await redis.stop();
      await offline;
      // 꺼져 있는 동안 실패해야 함
      await expect(client.set('b', '1')).rejects.toThrow();

      const ready = new Promise((r) => client.once('ready', r));
      await redis.start();
      await ready;
      await expect(client.get('a')).resolves.toBeNull();
      expect(redis.commands).not.toContain('SET');
    } finally {
      client.destroy();
      await redis.stop();
    }
  }, 10_000);
});
