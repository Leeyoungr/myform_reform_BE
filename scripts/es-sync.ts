import { esClient } from '../src/config/elasticsearch.js';
import prisma from '../src/config/prisma.config.js';
import { ensureSearchIndex } from '../src/search/indexManager.js';
import { migrationService } from '../src/routes/search/migration.service.js';
import {
  searchReconcileQueue,
  searchSyncQueue
} from '../src/worker/search.queue.js';
import {
  findOrphanDocs,
  getDbTime,
  saveLastReconciledAt
} from '../src/worker/search.reconcile.js';

// 기존 데이터 ES 색인용
async function syncAllDataToES() {
  try {
    const created = await ensureSearchIndex();
    if (created) console.log(`인덱스 생성: ${created}`);

    const startedAt = await getDbTime();
    await migrationService.syncAllToES();

    // DB에 없는 글 삭제
    const orphans = await findOrphanDocs();
    await migrationService.deleteDocuments(orphans);
    console.log(`DB에 없는 문서 ${orphans.length}개 삭제`);

    // 이후 대조는 여기부터
    await saveLastReconciledAt(startedAt);
    console.log(
      'Data synchronization to Elasticsearch completed successfully.'
    );
  } catch (error) {
    console.error('Error during data synchronization to Elasticsearch:', error);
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

syncAllDataToES();
