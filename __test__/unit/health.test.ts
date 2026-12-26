/** /health 오류 원문 숨김 */
const LEAK = 'connect ECONNREFUSED 10.0.0.5:5432 password=secret';
const checks = {
  prisma: jest.fn(),
  redis: jest.fn(),
  elasticsearch: jest.fn(),
  bullmq: jest.fn()
};

jest.mock('../../src/config/prisma.config', () => ({
  prisma: { $queryRaw: () => checks.prisma() }
}));
jest.mock('../../src/config/redis', () => ({
  redisClient: { ping: () => checks.redis() }
}));
jest.mock('../../src/config/elasticsearch', () => ({
  esClient: { ping: () => checks.elasticsearch() }
}));
jest.mock('../../src/worker/search.queue', () => ({
  searchSyncQueue: { getJobCounts: () => checks.bullmq() }
}));

import { CheckService } from '../../src/routes/common/check.service';

const names = Object.keys(checks) as (keyof typeof checks)[];
let log: jest.SpyInstance;

beforeEach(() => {
  for (const name of names) checks[name].mockReset().mockResolvedValue('ok');
  log = jest.spyOn(console, 'error').mockImplementation();
});
afterEach(() => jest.useRealTimers());

test('모두 정상이면 healthy', async () => {
  const result = await new CheckService().healthCheck();
  expect(result.status).toBe('healthy');
});

test.each(names)('%s 오류: 원문은 로그에만', async (name) => {
  checks[name].mockRejectedValue(new Error(LEAK));
  const result = await new CheckService().healthCheck();
  expect(result.status).toBe('unhealthy');
  expect(result.services[name]).toMatchObject({
    status: 'down',
    error: expect.stringMatching(/연결 실패$/)
  });
  expect(JSON.stringify(result)).not.toMatch(/ECONNREFUSED|10\.0|secret/);
  expect(log.mock.calls.flat().map(String).join()).toContain(LEAK);
});

test.each(names)('%s 무응답: 기다리지 않고 down', async (name) => {
  jest.useFakeTimers();
  checks[name].mockReturnValue(new Promise(() => {}));
  const result = new CheckService().healthCheck();
  await jest.advanceTimersByTimeAsync(2000);
  expect((await result).services[name].status).toBe('down');
});
