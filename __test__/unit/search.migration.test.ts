// ─── 가짜 DB (ID순 조회) ───
let rows: string[];
let onFetch: (page: number) => void;
let indexed: { index: string; id: string }[];

const model = {
  count: jest.fn(async () => rows.length),
  findMany: jest.fn(async ({ where, cursor, skip = 0, take }: any) => {
    onFetch(model.findMany.mock.calls.length);
    let from = 0;
    if (cursor) {
      from = rows.indexOf(cursor.item_id);
      if (from < 0) return []; // Prisma와 같은 동작
    }
    return rows
      .slice(from + skip)
      .filter((id) => !where || id > where.item_id.gt)
      .slice(0, take)
      .map((id) => ({ item_id: id, title: id }));
  })
};
const esClient = {
  bulk: jest.fn(async ({ operations }: any) => {
    for (const { index } of operations)
      if (index) indexed.push({ index: index._index, id: index._id });
    return { errors: false, items: [] };
  })
};

jest.mock('../../src/config/elasticsearch', () => ({ esClient }));
jest.mock('../../src/config/prisma.config', () => ({
  __esModule: true,
  default: {}
}));

import { migrationService } from '../../src/routes/search/migration.service';

const ids = () => indexed.map(({ id }) => id.replace('ITEM_', ''));
const run = (index?: string) =>
  migrationService.migrateDomain('ITEM', model, 2, index);

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation();
  rows = ['a', 'b', 'c', 'd', 'e'];
  indexed = [];
  onFetch = () => {};
});

test('모든 글을 정한 인덱스에 색인하고 건수 반환', async () => {
  expect(await run('search_integration_v2')).toEqual({
    processed: 5,
    failed: 0
  });
  expect(ids()).toEqual(['a', 'b', 'c', 'd', 'e']);
  expect(new Set(indexed.map(({ index }) => index))).toEqual(
    new Set(['search_integration_v2'])
  );
});

test('인덱스를 정하지 않으면 별칭에 색인', async () => {
  await run();
  expect(indexed[0].index).toBe('search_integration');
});

test('도중에 앞쪽에 글이 늘어도 뒤쪽 글을 빠뜨리지 않음', async () => {
  onFetch = (page) => {
    if (page === 2) rows = ['a', 'b', 'b1', 'b2', 'b3', 'c', 'd', 'e'];
  };
  await run();
  expect(ids()).toEqual(['a', 'b', 'b1', 'b2', 'b3', 'c', 'd', 'e']);
});

test('앞 배치의 마지막 글이 지워져도 이어서 색인', async () => {
  onFetch = (page) => {
    if (page === 2) rows = rows.filter((id) => id !== 'b');
  };
  await run();
  expect(ids()).toEqual(['a', 'b', 'c', 'd', 'e']);
});
