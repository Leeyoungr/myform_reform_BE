/**
 * 무중단 재색인
 *
 *   npm run es:reindex                          # 새 인덱스를 채운 뒤 별칭 전환
 *   npm run es:reindex -- --decompound mixed    # 복합어 분해 방식 비교 (discard, mixed, none)
 *   npm run es:reindex -- --rollback search_integration_v1
 *   npm run es:reindex -- --delete search_integration_v1
 *
 * 전환 중 바뀐 글은 실행 중인 서버의 워커가 반영합니다.
 */
import { parseArgs } from 'util';
import { esClient } from '../src/config/elasticsearch.js';
import prisma from '../src/config/prisma.config.js';
import {
  buildIndexDefinition,
  DECOMPOUND_MODES,
  type DecompoundMode
} from '../src/search/indexDefinition.js';
import { deleteOldIndex } from '../src/search/indexManager.js';
import { reindexSearch, rollbackSearch } from '../src/search/reindex.js';
import {
  searchReconcileQueue,
  searchSyncQueue
} from '../src/worker/search.queue.js';

async function run() {
  const { values } = parseArgs({
    options: {
      decompound: { type: 'string', default: 'discard' },
      rollback: { type: 'string' },
      delete: { type: 'string' }
    }
  });

  if (values.delete) {
    await deleteOldIndex(values.delete);
    console.log(`${values.delete} 삭제`);
    return;
  }

  const startedAt = Date.now();
  if (values.rollback) {
    const { previous, changed, orphans } = await rollbackSearch(
      values.rollback
    );
    console.log(
      `별칭 전환: ${previous.join(', ') || '없음'} → ${values.rollback}`
    );
    console.log(`다시 색인 ${changed}건, 삭제 ${orphans}건 등록`);
    return;
  }

  const mode = values.decompound as DecompoundMode;
  if (!DECOMPOUND_MODES.includes(mode))
    throw new Error(`--decompound 값: ${DECOMPOUND_MODES.join(', ')}`);

  const result = await reindexSearch(buildIndexDefinition(mode));
  console.log(
    `별칭 전환: ${result.previous.join(', ') || '없음'} → ${result.index} (${result.count}건, ${Date.now() - startedAt}ms)`
  );
  console.log(
    `전환 중 바뀐 글 ${result.changed}건, 삭제된 글 ${result.orphans}건 등록`
  );
}

async function main() {
  try {
    await run();
  } catch (error) {
    console.error('재색인 실패:', error);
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
