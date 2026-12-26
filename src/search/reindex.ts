import { esClient } from '../config/elasticsearch.js';
import { migrationService } from '../routes/search/migration.service.js';
import { getDbTime, reconcileSearchIndex } from '../worker/search.reconcile.js';
import type { IndexDefinition } from './indexDefinition.js';
import { createSearchIndex, switchAlias } from './indexManager.js';

// 전환 전 검사
async function verifyIndex(index: string, expected: number) {
  const { count } = await esClient.count({ index });
  if (count !== expected)
    throw new Error(`문서 수가 다름: 색인 ${expected}건, ES ${count}건`);

  // 분석기와 정렬 필드 확인
  await esClient.search({
    index,
    size: 1,
    query: { multi_match: { query: '유니폼', fields: ['title', 'content'] } },
    sort: [{ createdAt: 'desc' }, { id: 'asc' }]
  });
}

// 전환 중 바뀐 글 반영
async function catchUp(since: string | null) {
  try {
    return await reconcileSearchIndex(since);
  } catch (error) {
    console.error(error);
    throw new Error(
      '별칭은 전환됨. 그동안 바뀐 글을 반영하지 못했으니 npm run es:sync를 실행하세요.'
    );
  }
}

// 새 인덱스를 채운 뒤 별칭 전환
export async function reindexSearch(definition?: IndexDefinition) {
  const startedAt = await getDbTime();
  const index = await createSearchIndex(definition);

  let count: number;
  try {
    count = await migrationService.syncAllToES(index);
    await verifyIndex(index, count);
  } catch (error) {
    // 별칭은 이전 인덱스 그대로
    await esClient.indices
      .delete({ index })
      .catch((err) => console.error(`${index} 삭제 실패:`, err.message));
    throw error;
  }

  const previous = await switchAlias(index);
  const { changed, orphans } = await catchUp(startedAt);
  return { index, previous, count, changed, orphans };
}

// 이전 인덱스로 되돌리기
export async function rollbackSearch(index: string) {
  if (!(await esClient.indices.exists({ index })))
    throw new Error(`없는 인덱스: ${index}`);
  const previous = await switchAlias(index);
  // 언제부터 비었는지 알 수 없어 전체 비교
  const { changed, orphans } = await catchUp(null);
  return { index, previous, changed, orphans };
}
