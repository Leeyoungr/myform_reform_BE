import { esClient } from '../../config/elasticsearch.js';
import prisma from '../../config/prisma.config.js';
import { SEARCH_ALIAS } from '../../search/indexDefinition.js';

type ModelDelegate<T> = {
  count: () => Promise<number>;
  findMany: (args: any) => Promise<T[]>;
};

type RecordLike = Record<string, any>;

const PK_MAP: Record<string, string> = {
  item: 'item_id',
  proposal: 'reform_proposal_id',
  request: 'reform_request_id'
};

const FIRST_PHOTO = { take: 1, orderBy: { photo_order: 'asc' } };

const INCLUDE_MAP: Record<string, () => any> = {
  item: () => ({ ['item_photo']: FIRST_PHOTO, owner: true }),
  proposal: () => ({
    ['reform_proposal_photo']: FIRST_PHOTO,
    owner: true
  }),
  request: () => ({ ['reform_request_photo']: FIRST_PHOTO, user: true })
};

function normalizeDoc(doc: RecordLike, pkField: string) {
  return { ...doc, id: String(doc[pkField] ?? doc.id) };
}

async function fetchBatch<T extends RecordLike>(
  model: ModelDelegate<T>,
  pkField: string,
  lastId: string | null,
  batchSize: number,
  include: any
) {
  return await model.findMany({
    // 앞 배치의 마지막 글이 지워져도 이어짐
    ...(lastId ? { where: { [pkField]: { gt: lastId } } } : {}),
    orderBy: { [pkField]: 'asc' },
    take: batchSize,
    include
  });
}

// 실패 건수 반환
async function runBulk(operations: any[]): Promise<number> {
  const body = await esClient.bulk(
    { refresh: true, operations },
    { requestTimeout: 30_000 }
  );
  if (!body.errors) return 0;

  let failed = 0;
  for (const item of body.items) {
    const action = item.index ?? item.delete;
    if (action?.error) {
      failed++;
      console.error('Bulk item failed:', action.error, 'id:', action._id);
    }
  }
  return failed;
}

export const migrationService = {
  // 색인한 문서 수 반환
  async syncAllToES(index = SEARCH_ALIAS): Promise<number> {
    const BATCH_SIZE = 100;

    console.log('🚀 데이터 마이그레이션 시작...');

    // 각 도메인별 마이그레이션 실행
    const domains: [string, ModelDelegate<RecordLike>][] = [
      ['ITEM', prisma.item],
      ['PROPOSAL', prisma.reform_proposal],
      ['REQUEST', prisma.reform_request]
    ];
    let processed = 0;
    let failed = 0;
    for (const [type, model] of domains) {
      const result = await this.migrateDomain(type, model, BATCH_SIZE, index);
      processed += result.processed;
      failed += result.failed;
    }
    if (failed > 0) throw new Error(`색인 실패 ${failed}건`);

    console.log('✅ 모든 데이터 동기화 완료!');
    return processed;
  },

  // DB에 없는 문서 삭제
  async deleteDocuments(docs: { type: string; id: string }[]) {
    if (docs.length === 0) return;
    const failed = await runBulk(
      docs.map(({ type, id }) => ({
        delete: { ['_index']: SEARCH_ALIAS, ['_id']: `${type}_${id}` }
      }))
    );
    if (failed > 0) throw new Error(`색인 삭제 실패 ${failed}건`);
  },

  buildDocument(type: string, doc: RecordLike) {
    const base = {
      id: doc.id,
      type,
      title: doc.title || null,
      content: doc.content || null,
      imageUrl:
        doc.item_photo?.[0]?.content ??
        doc.reform_proposal_photo?.[0]?.content ??
        doc.reform_request_photo?.[0]?.content ??
        null,
      avgStar: doc.avg_star ? parseFloat(doc.avg_star) : 0,
      reviewCount: doc.review_count ?? 0,
      authorName: doc.user?.nickname ?? doc.owner?.nickname ?? 'Unknown',
      createdAt: doc.created_at ? new Date(doc.created_at).toISOString() : null
    };
    if (type === 'REQUEST') {
      return {
        ...base,
        minPrice: Number(doc.min_budget) || 0,
        maxPrice: Number(doc.max_budget) || 0
      };
    } else {
      const p = Number(doc.price) || 0;
      return {
        ...base,
        price: p
      };
    }
  },

  async migrateDomain(
    type: string,
    model: ModelDelegate<RecordLike>,
    batchSize = 100,
    index = SEARCH_ALIAS
  ): Promise<{ processed: number; failed: number }> {
    console.log(`📦 [${type}] 동기화 시작...`);

    let lastId: string | null = null;
    const total = await model.count();
    let processed = 0;
    let failed = 0;

    const key = String(type).toLowerCase();
    const pkField = PK_MAP[key] ?? 'id';
    const include = (INCLUDE_MAP[key] ?? (() => ({})))();

    // 도중에 글이 늘어도 끝까지
    for (;;) {
      const records: RecordLike[] = await fetchBatch(
        model,
        pkField,
        lastId,
        batchSize,
        include
      );
      if (!records.length) break;

      const operations = records.flatMap((doc: RecordLike) => {
        const normalized = normalizeDoc(doc, pkField);
        return [
          {
            index: {
              ['_index']: index,
              ['_id']: `${type}_${normalized.id}`
            }
          },
          this.buildDocument(type, normalized)
        ];
      });

      try {
        failed += await runBulk(operations);
      } catch (err) {
        failed += records.length;
        console.error(
          'Bulk request failed for batch starting at id',
          lastId,
          err
        );
      }

      processed += records.length;
      lastId = String(
        records[records.length - 1][pkField] ?? records[records.length - 1].id
      );
      console.log(`   -> ${processed}/${total}개 처리 완료...`);
    }
    return { processed, failed };
  }
};
