const workers: Record<string, any> = {};
const upsertJobScheduler = jest.fn(async () => undefined);
const redisEvents: Record<string, () => void> = {};
const client = {
  on: (event: string, listener: () => void) => {
    redisEvents[event] = listener;
  }
};

jest.mock('bullmq', () => ({
  Worker: jest.fn((name: string, _process: unknown, options: any) => {
    workers[name] = options;
    return { on: jest.fn() };
  }),
  Queue: jest.fn(() => ({
    on: jest.fn(),
    client: Promise.resolve(client),
    upsertJobScheduler
  }))
}));
jest.mock('../../src/worker/search.sync', () => ({}));
jest.mock('../../src/worker/search.reconcile', () => ({}));

const FIVE_MINUTES = 5 * 60 * 1000;

beforeAll(async () => {
  jest.useFakeTimers();
  process.env.REDIS_HOST = 'redis.test';
  process.env.REDIS_PORT = '6390';
  await import('../../src/worker/search.worker');
  await jest.advanceTimersByTimeAsync(0);
});

afterAll(() => jest.useRealTimers());

describe('색인 워커 설정', () => {
  test('두 워커 모두 환경 변수의 Redis에 연결', () => {
    expect(Object.keys(workers)).toHaveLength(2);
    for (const { connection } of Object.values(workers))
      expect(connection).toMatchObject({ host: 'redis.test', port: 6390 });
  });

  test('시작할 때 5분 주기 등록', () => {
    expect(upsertJobScheduler).toHaveBeenCalledTimes(1);
    expect(upsertJobScheduler).toHaveBeenCalledWith('search-reconcile', {
      every: FIVE_MINUTES
    });
  });

  test('Redis에 다시 연결되면 다시 등록', () => {
    upsertJobScheduler.mockClear();
    redisEvents.ready();
    expect(upsertJobScheduler).toHaveBeenCalledTimes(1);
  });

  test('연결이 끊기지 않아도 5분마다 다시 등록', async () => {
    upsertJobScheduler.mockClear();
    await jest.advanceTimersByTimeAsync(FIVE_MINUTES);
    expect(upsertJobScheduler).toHaveBeenCalledTimes(1);
  });
});
