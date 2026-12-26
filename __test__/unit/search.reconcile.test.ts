const calls: string[] = [];
const redis = { get: jest.fn(), set: jest.fn() };
const searchSyncQueue = {
  client: Promise.resolve(redis),
  getFailedCount: jest.fn(),
  retryJobs: jest.fn()
};
const enqueueSearchSyncBulk = jest.fn();
const esClient = { search: jest.fn() };
const findMany = jest.fn();
const prisma = {
  $queryRaw: jest.fn(),
  item: { findMany },
  reform_proposal: { findMany },
  reform_request: { findMany }
};

jest.mock('../../src/worker/search.queue', () => ({
  searchSyncQueue,
  enqueueSearchSyncBulk
}));
jest.mock('../../src/config/elasticsearch', () => ({ esClient }));
jest.mock('../../src/config/prisma.config', () => ({
  __esModule: true,
  default: prisma
}));

import { reconcileSearchIndex } from '../../src/worker/search.reconcile';

const NOW = '2026-12-27 01:00:00';
const hit = (type: string, id: string) => ({ _source: { type, id } });

beforeEach(() => {
  jest.resetAllMocks();
  calls.length = 0;
  prisma.$queryRaw
    .mockResolvedValueOnce([{ now: NOW }])
    .mockResolvedValueOnce([{ type: 'ITEM', id: 'i1' }]);
  searchSyncQueue.getFailedCount.mockResolvedValue(0);
  esClient.search.mockImplementation(async () => {
    calls.push('ES');
    return { hits: { hits: [hit('REQUEST', 'r1'), hit('REQUEST', 'r2')] } };
  });
  findMany.mockImplementation(async () => {
    calls.push('DB');
    return [{ reform_request_id: 'r1' }];
  });
});

describe('DB·ES 대조', () => {
  test('바뀐 글은 UPSERT, DB에 없는 글은 DELETE로 등록', async () => {
    const result = await reconcileSearchIndex();

    expect(enqueueSearchSyncBulk).toHaveBeenNthCalledWith(1, [
      { type: 'ITEM', id: 'i1', action: 'UPSERT' }
    ]);
    expect(enqueueSearchSyncBulk).toHaveBeenNthCalledWith(2, [
      { type: 'REQUEST', id: 'r2', action: 'DELETE' }
    ]);
    expect(result).toEqual({ changed: 1, retried: 0, orphans: 1 });
  });

  test('ES를 먼저 읽고 DB를 나중에 확인', async () => {
    await reconcileSearchIndex();
    expect(calls).toEqual(['ES', 'DB']);
  });

  test('등록에 실패하면 대조 시각을 남기지 않음', async () => {
    enqueueSearchSyncBulk.mockRejectedValueOnce(new Error('OOM'));
    await expect(reconcileSearchIndex()).rejects.toThrow('OOM');
    expect(redis.set).not.toHaveBeenCalled();
  });

  test('조회 전에 읽은 DB 시각을 저장', async () => {
    await reconcileSearchIndex();
    expect(redis.set).toHaveBeenCalledWith('search:lastReconciledAt', NOW);
  });

  test('ES가 멈춰도 바뀐 글 등록과 시각 저장은 끝냄', async () => {
    esClient.search.mockReset().mockRejectedValue(new Error('ES 중단'));
    await expect(reconcileSearchIndex()).rejects.toThrow('ES 중단');
    expect(enqueueSearchSyncBulk).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalled();
  });

  test.each([
    ['정하지 않으면 저장한 시각부터', undefined, true],
    ['시각을 정하면 그 시각부터', '2026-12-27 00:30:00', false],
    ['null이면 전체', null, false]
  ])('%s 비교', async (_name, from, readsRedis) => {
    redis.get.mockResolvedValue('2026-12-27 00:50:00');
    await reconcileSearchIndex(from);
    expect(redis.get).toHaveBeenCalledTimes(readsRedis ? 1 : 0);

    // 바뀐 글 조회 조건
    const values = JSON.stringify(prisma.$queryRaw.mock.calls[1].slice(1));
    const since = from === undefined ? '2026-12-27 00:50:00' : from;
    if (since) expect(values).toContain(since);
    else expect(values).not.toContain('interval');
  });

  test('실패 목록이 있으면 재시도', async () => {
    searchSyncQueue.getFailedCount.mockResolvedValue(3);
    await reconcileSearchIndex();
    expect(searchSyncQueue.retryJobs).toHaveBeenCalledWith({ state: 'failed' });
  });
});
