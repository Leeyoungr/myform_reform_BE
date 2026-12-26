const esClient = { index: jest.fn(), delete: jest.fn() };
const prisma = {
  item: { findUnique: jest.fn() },
  reform_proposal: { findUnique: jest.fn() },
  reform_request: { findUnique: jest.fn() }
};

jest.mock('../../src/config/elasticsearch', () => ({ esClient }));
jest.mock('../../src/config/prisma.config', () => ({
  __esModule: true,
  default: prisma
}));

import { syncSearchDocument } from '../../src/worker/search.sync';

beforeEach(() => jest.resetAllMocks());

describe('색인 작업 처리', () => {
  test.each([
    ['ITEM', prisma.item, { item_id: '1', price: 3000 }, { price: 3000 }],
    [
      'PROPOSAL',
      prisma.reform_proposal,
      { reform_proposal_id: '1', price: 5000 },
      { price: 5000 }
    ],
    [
      'REQUEST',
      prisma.reform_request,
      { reform_request_id: '1', min_budget: 100, max_budget: 200 },
      { minPrice: 100, maxPrice: 200 }
    ]
  ] as const)('%s: DB의 최신 값으로 색인', async (type, model, row, fields) => {
    model.findUnique.mockResolvedValue({ ...row, title: '최신 제목' });
    await syncSearchDocument({ type, id: '1', action: 'UPSERT' });

    expect(esClient.index).toHaveBeenCalledWith(
      expect.objectContaining({
        id: `${type}_1`,
        refresh: true,
        document: expect.objectContaining({
          id: '1',
          type,
          title: '최신 제목',
          ...fields
        })
      })
    );
  });

  test('DELETE: DB 조회 없이 문서 삭제, 404는 무시', async () => {
    await syncSearchDocument({ type: 'REQUEST', id: '1', action: 'DELETE' });

    expect(prisma.reform_request.findUnique).not.toHaveBeenCalled();
    expect(esClient.delete).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'REQUEST_1', refresh: true }),
      { ignore: [404] }
    );
  });

  test('UPSERT인데 DB에 없으면 문서 삭제', async () => {
    prisma.reform_request.findUnique.mockResolvedValue(null);
    await syncSearchDocument({ type: 'REQUEST', id: '1', action: 'UPSERT' });

    expect(esClient.index).not.toHaveBeenCalled();
    expect(esClient.delete).toHaveBeenCalledTimes(1);
  });

  test('ES 오류는 던져서 재시도하게 함', async () => {
    esClient.delete.mockRejectedValue(new Error('timeout'));
    await expect(
      syncSearchDocument({ type: 'ITEM', id: '1', action: 'DELETE' })
    ).rejects.toThrow('timeout');
  });
});
