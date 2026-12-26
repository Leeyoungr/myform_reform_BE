const add = jest.fn();
const addBulk = jest.fn();
const queues: Record<string, any> = {};

jest.mock('bullmq', () => ({
  Queue: jest.fn((name: string, options: any) => {
    queues[name] = options;
    return { add, addBulk, on: jest.fn() };
  })
}));

import {
  enqueueSearchSync,
  enqueueSearchSyncBulk,
  SEARCH_SYNC_QUEUE,
  type SearchSyncJob
} from '../../src/worker/search.queue';

const job: SearchSyncJob = { type: 'REQUEST', id: 'r1', action: 'DELETE' };

beforeEach(() => jest.resetAllMocks());

describe('색인 작업 등록', () => {
  test('작업 내용을 그대로 등록', async () => {
    await enqueueSearchSync(job);
    expect(add).toHaveBeenCalledWith(
      expect.stringContaining('REQUEST_r1'),
      job
    );
  });

  test('등록에 실패해도 예외 없이 로그만 남김', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation();
    add.mockRejectedValue(new Error('OOM command not allowed'));

    await expect(enqueueSearchSync(job)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('DELETE REQUEST_r1'),
      expect.any(Error)
    );
  });

  test('대조 작업의 등록 실패는 예외로 알림', async () => {
    addBulk.mockRejectedValue(new Error('OOM'));
    await expect(enqueueSearchSyncBulk([job])).rejects.toThrow('OOM');
  });

  test('Queue 연결은 바로 실패하고 10번 재시도', () => {
    const options = queues[SEARCH_SYNC_QUEUE];
    expect(options.connection.enableOfflineQueue).toBe(false);
    expect(options.defaultJobOptions).toMatchObject({
      attempts: 10,
      backoff: { type: 'exponential', delay: 1000 }
    });
    expect(options.defaultJobOptions.removeOnFail).toBeDefined();
  });
});
