import { Worker, Job } from 'bullmq';
import { redisOptions } from '../config/redis.options.js';
import {
  SEARCH_RECONCILE_QUEUE,
  SEARCH_SYNC_QUEUE,
  searchReconcileQueue,
  type SearchSyncJob
} from './search.queue.js';
import { reconcileSearchIndex } from './search.reconcile.js';
import { syncSearchDocument } from './search.sync.js';

const RECONCILE_INTERVAL = 5 * 60 * 1000; // 5분

// 색인 작업 워커
export const searchWorker = new Worker<SearchSyncJob>(
  SEARCH_SYNC_QUEUE,
  async (job: Job<SearchSyncJob>) => {
    const { type, id, action } = job.data;
    console.log(`[Worker] 처리 중: ${action} - ${type}_${id}`);
    await syncSearchDocument(job.data);
  },
  { connection: redisOptions }
);

searchWorker.on('completed', (job) => console.log(`✅ Job ${job.id} 완료`));
searchWorker.on('failed', (job, err) =>
  console.error(`❌ Job ${job?.id} 실패:`, err)
);
searchWorker.on('error', (err) =>
  console.error('[Worker] Redis 오류:', err.message)
);

// DB·ES 대조 워커
export const searchReconcileWorker = new Worker(
  SEARCH_RECONCILE_QUEUE,
  async () => reconcileSearchIndex(),
  { connection: redisOptions }
);

searchReconcileWorker.on('completed', (_job, result) =>
  console.log('[Reconcile] 완료:', result)
);
searchReconcileWorker.on('failed', (_job, err) =>
  console.error('[Reconcile] 실패:', err)
);
searchReconcileWorker.on('error', (err) =>
  console.error('[Reconcile] Redis 오류:', err.message)
);

// 주기 등록 (여러 번 해도 같은 주기 하나)
const registerReconcile = () =>
  searchReconcileQueue
    .upsertJobScheduler('search-reconcile', { every: RECONCILE_INTERVAL })
    .catch((err) => console.error('[Reconcile] 주기 등록 실패:', err));

// Redis에 다시 연결될 때마다 등록
searchReconcileQueue.client
  .then((client) => {
    client.on('ready', registerReconcile);
    return registerReconcile();
  })
  .catch((err) => console.error('[Reconcile] Redis 연결 실패:', err));

// 연결은 그대로인데 주기만 사라진 경우
setInterval(registerReconcile, RECONCILE_INTERVAL).unref();
