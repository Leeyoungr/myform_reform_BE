import { esClient } from '../src/config/elasticsearch.js';
import prisma from '../src/config/prisma.config.js';
import {
  searchReconcileQueue,
  searchSyncQueue
} from '../src/worker/search.queue.js';
import { reconcileSearchIndex } from '../src/worker/search.reconcile.js';

// 5분 주기를 기다리지 않는 DB·ES 대조 (색인은 실행 중인 서버의 워커가 처리)
async function main() {
  try {
    const { changed, retried, orphans } = await reconcileSearchIndex();
    console.log(
      `다시 색인 ${changed}건, 실패 작업 재시도 ${retried}건, DB에 없는 글 삭제 ${orphans}건 등록`
    );
  } catch (error) {
    console.error('대조 실패:', error);
    process.exitCode = 1;
  } finally {
    await Promise.all([
      searchSyncQueue.close(),
      searchReconcileQueue.close(),
      prisma.$disconnect(),
      esClient.close()
    ]);
  }
}

main();
