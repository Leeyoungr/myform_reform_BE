import { esClient } from '../config/elasticsearch.js';
import prisma from '../config/prisma.config.js';
import { migrationService } from '../routes/search/migration.service.js';
import { SEARCH_ALIAS } from '../search/indexDefinition.js';
import type { SearchSyncJob } from './search.queue.js';

const FIRST_PHOTO = {
  take: 1,
  orderBy: { photo_order: 'asc' }
} as const;

// 글 종류별 조회
const findRecord = {
  ITEM: async (id: string) => {
    const row = await prisma.item.findUnique({
      where: { item_id: id },
      include: { item_photo: FIRST_PHOTO, owner: true }
    });
    return row && { ...row, id: row.item_id };
  },
  PROPOSAL: async (id: string) => {
    const row = await prisma.reform_proposal.findUnique({
      where: { reform_proposal_id: id },
      include: { reform_proposal_photo: FIRST_PHOTO, owner: true }
    });
    return row && { ...row, id: row.reform_proposal_id };
  },
  REQUEST: async (id: string) => {
    const row = await prisma.reform_request.findUnique({
      where: { reform_request_id: id },
      include: { reform_request_photo: FIRST_PHOTO, user: true }
    });
    return row && { ...row, id: row.reform_request_id };
  }
};

// 색인 작업 처리 (중복 실행 가능)
export const syncSearchDocument = async ({
  type,
  id,
  action
}: SearchSyncJob): Promise<void> => {
  const esId = `${type}_${id}`;
  const record = action === 'UPSERT' ? await findRecord[type](id) : null;

  // 삭제 작업 또는 DB에 없는 글
  if (!record) {
    await esClient.delete(
      { index: SEARCH_ALIAS, id: esId, refresh: true },
      { ignore: [404] }
    );
    return;
  }

  await esClient.index({
    index: SEARCH_ALIAS,
    id: esId,
    document: migrationService.buildDocument(type, record),
    refresh: true // 실시간 검색에 반영
  });
};
