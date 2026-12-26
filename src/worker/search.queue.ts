import { Queue } from 'bullmq';
import { redisOptions } from '../config/redis.options.js';

export const SEARCH_SYNC_QUEUE = 'search-sync-queue';
export const SEARCH_RECONCILE_QUEUE = 'search-reconcile-queue';

// Job 데이터 타입 정의
export interface SearchSyncJob {
  type: 'ITEM' | 'PROPOSAL' | 'REQUEST';
  id: string;
  action: 'UPSERT' | 'DELETE';
}

// Queue는 바로 실패, Worker는 재연결 대기
const producerConnection = {
  ...redisOptions,
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1
};

// Redis 큐 생성
export const searchSyncQueue = new Queue<SearchSyncJob>(SEARCH_SYNC_QUEUE, {
  connection: producerConnection,
  defaultJobOptions: {
    attempts: 10, // 마지막 시도까지 약 9분
    backoff: { type: 'exponential', delay: 1000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 5000 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 5000 }
  }
});

// DB·ES 대조 큐
export const searchReconcileQueue = new Queue(SEARCH_RECONCILE_QUEUE, {
  connection: producerConnection,
  defaultJobOptions: {
    removeOnComplete: { count: 10 },
    removeOnFail: { count: 10 }
  }
});

searchSyncQueue.on('error', (err) =>
  console.error('[SearchQueue] Redis 오류:', err.message)
);
searchReconcileQueue.on('error', (err) =>
  console.error('[ReconcileQueue] Redis 오류:', err.message)
);

const toJob = (data: SearchSyncJob) => ({
  name: `${data.type}_${data.id}_${Date.now()}`,
  data
});

// 색인 작업 등록 (실패해도 API는 성공)
export const enqueueSearchSync = async (data: SearchSyncJob): Promise<void> => {
  try {
    const job = toJob(data);
    await searchSyncQueue.add(job.name, job.data);
  } catch (err) {
    // 누락분은 대조 작업이 보충
    console.error(
      `[SearchQueue] 등록 실패: ${data.action} ${data.type}_${data.id}`,
      err
    );
  }
};

// 대조 작업용 (실패하면 예외)
export const enqueueSearchSyncBulk = async (
  jobs: SearchSyncJob[]
): Promise<void> => {
  if (jobs.length > 0) await searchSyncQueue.addBulk(jobs.map(toJob));
};
