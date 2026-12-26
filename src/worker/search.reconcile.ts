import { Prisma } from '@prisma/client';
import { esClient } from '../config/elasticsearch.js';
import prisma from '../config/prisma.config.js';
import { SEARCH_ALIAS } from '../search/indexDefinition.js';
import {
  enqueueSearchSyncBulk,
  searchSyncQueue,
  type SearchSyncJob
} from './search.queue.js';

type DocType = SearchSyncJob['type'];
type DocRef = Pick<SearchSyncJob, 'type' | 'id'>;

const LAST_RECONCILED_KEY = 'search:lastReconciledAt';
const PAGE_SIZE = 1000;

// DB 기준 현재 시각 (UTC)
export const getDbTime = async (): Promise<string> => {
  const [row] = await prisma.$queryRaw<{ now: string }[]>`
    SELECT (now() AT TIME ZONE 'UTC')::text AS now`;
  return row.now;
};

export const saveLastReconciledAt = async (time: string): Promise<void> => {
  const redis = await searchSyncQueue.client;
  await redis.set(LAST_RECONCILED_KEY, time);
};

const getLastReconciledAt = async (): Promise<string | null> => {
  const redis = await searchSyncQueue.client;
  return redis.get(LAST_RECONCILED_KEY);
};

// 바뀐 글 조회 (기록이 없으면 전체)
const findChangedDocs = (since: string | null): Promise<DocRef[]> => {
  // 1분 겹침
  const changed = since
    ? Prisma.sql`WHERE updated_at >= ${since}::timestamp - interval '1 minute'`
    : Prisma.empty;
  return prisma.$queryRaw<DocRef[]>`
    SELECT 'ITEM' AS type, item_id::text AS id FROM item ${changed}
    UNION ALL
    SELECT 'PROPOSAL', reform_proposal_id::text FROM reform_proposal ${changed}
    UNION ALL
    SELECT 'REQUEST', reform_request_id::text FROM reform_request ${changed}`;
};

// DB에 있는 ID
const findExistingIds = async (
  type: DocType,
  ids: string[]
): Promise<string[]> => {
  switch (type) {
    case 'ITEM': {
      const rows = await prisma.item.findMany({
        where: { item_id: { in: ids } },
        select: { item_id: true }
      });
      return rows.map((r) => r.item_id);
    }
    case 'PROPOSAL': {
      const rows = await prisma.reform_proposal.findMany({
        where: { reform_proposal_id: { in: ids } },
        select: { reform_proposal_id: true }
      });
      return rows.map((r) => r.reform_proposal_id);
    }
    case 'REQUEST': {
      const rows = await prisma.reform_request.findMany({
        where: { reform_request_id: { in: ids } },
        select: { reform_request_id: true }
      });
      return rows.map((r) => r.reform_request_id);
    }
  }
};

// ES에만 남은 글 조회 (ES 먼저, DB 나중)
export const findOrphanDocs = async (): Promise<DocRef[]> => {
  const orphans: DocRef[] = [];
  let after: string[] | undefined;

  for (;;) {
    const res = await esClient.search<DocRef>({
      index: SEARCH_ALIAS,
      size: PAGE_SIZE,
      _source: ['type', 'id'],
      sort: [{ type: 'asc' }, { id: 'asc' }],
      ...(after ? { search_after: after } : {})
    });
    const docs = res.hits.hits.flatMap((hit) => hit._source ?? []);

    for (const type of ['ITEM', 'PROPOSAL', 'REQUEST'] as const) {
      const ids = docs.filter((d) => d.type === type).map((d) => d.id);
      if (ids.length === 0) continue;
      const existing = new Set(await findExistingIds(type, ids));
      for (const id of ids) if (!existing.has(id)) orphans.push({ type, id });
    }

    if (docs.length < PAGE_SIZE) return orphans;
    const last = docs[docs.length - 1];
    after = [last.type, last.id];
  }
};

// DB·ES 대조 (since가 null이면 전체)
export const reconcileSearchIndex = async (from?: string | null) => {
  const since = from === undefined ? await getLastReconciledAt() : from;
  const startedAt = await getDbTime();

  // 바뀐 글 다시 색인
  const changed = await findChangedDocs(since);
  await enqueueSearchSyncBulk(
    changed.map((doc) => ({ ...doc, action: 'UPSERT' }))
  );
  await saveLastReconciledAt(startedAt);

  // 실패한 작업 재시도
  const retried = await searchSyncQueue.getFailedCount();
  if (retried > 0) await searchSyncQueue.retryJobs({ state: 'failed' });

  // DB에 없는 글 삭제
  const orphans = await findOrphanDocs();
  await enqueueSearchSyncBulk(
    orphans.map((doc) => ({ ...doc, action: 'DELETE' }))
  );

  return { changed: changed.length, retried, orphans: orphans.length };
};
