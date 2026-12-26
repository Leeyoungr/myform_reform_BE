// ─── 가짜 ES (인덱스와 별칭만) ───
const ALIAS = 'search_integration';
const V1 = `${ALIAS}_v1`;
const V2 = `${ALIAS}_v2`;
let indices: Set<string>;
let aliasOf: string[];
let calls: string[];
let count: number;

const esClient = {
  indices: {
    exists: jest.fn(
      async ({ index }: any) =>
        indices.has(index) || (index === ALIAS && aliasOf.length > 0)
    ),
    existsAlias: jest.fn(async () => aliasOf.length > 0),
    getAlias: jest.fn(async () =>
      Object.fromEntries(aliasOf.map((i) => [i, {}]))
    ),
    get: jest.fn(async () =>
      Object.fromEntries(
        [...indices].filter((i) => i !== ALIAS).map((i) => [i, {}])
      )
    ),
    create: jest.fn(async ({ index, aliases }: any) => {
      calls.push(`create ${index}`);
      indices.add(index);
      if (aliases) aliasOf = [index];
    }),
    delete: jest.fn(async ({ index }: any) => {
      calls.push(`delete ${index}`);
      indices.delete(index);
    }),
    updateAliases: jest.fn(async ({ actions }: any) => {
      calls.push('switch');
      for (const { add, remove, remove_index: gone } of actions) {
        if (remove) aliasOf = aliasOf.filter((i) => i !== remove.index);
        if (gone) indices.delete(gone.index);
        if (add) aliasOf.push(add.index);
      }
    })
  },
  synonyms: {
    putSynonym: jest.fn(async () => void calls.push('synonyms'))
  },
  count: jest.fn(async () => ({ count })),
  search: jest.fn()
};
const migrationService = { syncAllToES: jest.fn() };
const reconcileSearchIndex = jest.fn();

jest.mock('../../src/config/elasticsearch', () => ({ esClient }));
jest.mock('../../src/routes/search/migration.service', () => ({
  migrationService
}));
jest.mock('../../src/worker/search.reconcile', () => ({
  getDbTime: async () => {
    calls.push('time');
    return 'T0';
  },
  reconcileSearchIndex
}));

import {
  createSearchIndex,
  deleteOldIndex,
  ensureSearchIndex
} from '../../src/search/indexManager';
import { reindexSearch, rollbackSearch } from '../../src/search/reindex';

const setState = (names: string[], alias: string[]) => {
  indices = new Set(names);
  aliasOf = alias;
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation();
  setState([V1], [V1]);
  calls = [];
  count = 800;
  migrationService.syncAllToES.mockImplementation(async (index: string) => {
    calls.push(`fill ${index}`);
    return 800;
  });
  esClient.search.mockResolvedValue({});
  reconcileSearchIndex.mockImplementation(async (since: string | null) => {
    calls.push(`reconcile ${since}`);
    return { changed: 2, orphans: 1 };
  });
});

describe('인덱스 만들기', () => {
  test('별칭이 없으면 v1을 만들고 별칭 연결', async () => {
    setState([], []);
    expect(await ensureSearchIndex()).toBe(V1);
    expect(aliasOf).toEqual([V1]);
    // 동의어가 먼저
    expect(calls).toEqual(['synonyms', `create ${V1}`]);
  });

  test('별칭이 있으면 그대로 둠', async () => {
    expect(await ensureSearchIndex()).toBeNull();
    expect(calls).toEqual([]);
  });

  test('별칭이 아닌 이전 인덱스는 건드리지 않고 안내', async () => {
    setState([ALIAS], []);
    await expect(ensureSearchIndex()).rejects.toThrow('es:reindex');
    expect(calls).toEqual([]);
  });

  test('가장 큰 번호 다음으로 생성', async () => {
    setState([V1, `${ALIAS}_v10`, V2], [V2]);
    expect(await createSearchIndex()).toBe(`${ALIAS}_v11`);
    expect(aliasOf).toEqual([V2]);
  });
});

describe('재색인', () => {
  test('새 인덱스를 채운 뒤 전환하고, 시작 시각부터 다시 비교', async () => {
    const result = await reindexSearch();
    expect(calls).toEqual([
      'time',
      'synonyms',
      `create ${V2}`,
      `fill ${V2}`,
      'switch',
      'reconcile T0'
    ]);
    expect(aliasOf).toEqual([V2]);
    // 되돌리기용으로 남김
    expect(indices.has(V1)).toBe(true);
    expect(result).toMatchObject({ index: V2, previous: [V1], count: 800 });
  });

  test('별칭 제거와 추가를 요청 한 번으로 처리', async () => {
    await reindexSearch();
    expect(esClient.indices.updateAliases).toHaveBeenCalledTimes(1);
    expect(
      (esClient.indices.updateAliases.mock.calls[0] as any)[0].actions
    ).toEqual([
      { remove: { index: V1, alias: ALIAS } },
      { add: { index: V2, alias: ALIAS } }
    ]);
  });

  test('별칭이 아닌 이전 인덱스에서도 전환', async () => {
    setState([ALIAS], []);
    await reindexSearch();
    expect(esClient.indices.updateAliases).toHaveBeenCalledTimes(1);
    expect(aliasOf).toEqual([V1]);
    expect([...indices]).toEqual([V1]);
  });

  test.each([
    [
      '색인 실패',
      () =>
        migrationService.syncAllToES.mockRejectedValue(new Error('색인 실패'))
    ],
    ['문서 수가 다름', () => void (count = 799)],
    [
      '새 인덱스 검색 오류',
      () => esClient.search.mockRejectedValue(new Error('검색 오류'))
    ]
  ])('%s: 별칭은 그대로, 새 인덱스만 삭제', async (_name, breakIt) => {
    breakIt();
    await expect(reindexSearch()).rejects.toThrow();
    expect(aliasOf).toEqual([V1]);
    expect([...indices]).toEqual([V1]);
    expect(calls).not.toContain('switch');
    expect(reconcileSearchIndex).not.toHaveBeenCalled();
  });

  test('인덱스를 만들지 못하면 아무것도 지우지 않음', async () => {
    // 동시에 실행한 다른 재색인이 먼저 만든 경우
    esClient.indices.create.mockRejectedValueOnce(
      new Error('resource_already_exists')
    );
    await expect(reindexSearch()).rejects.toThrow('already_exists');
    expect(esClient.indices.delete).not.toHaveBeenCalled();
  });

  test('전환 응답을 못 받아도 새 인덱스를 지우지 않음', async () => {
    esClient.indices.updateAliases.mockRejectedValueOnce(new Error('timeout'));
    await expect(reindexSearch()).rejects.toThrow('timeout');
    expect(esClient.indices.delete).not.toHaveBeenCalled();
  });

  test('바뀐 글 등록에 실패하면 할 일을 안내', async () => {
    reconcileSearchIndex.mockRejectedValue(new Error('Redis 중단'));
    await expect(reindexSearch()).rejects.toThrow('es:sync');
    expect(aliasOf).toEqual([V2]);
    expect(esClient.indices.delete).not.toHaveBeenCalled();
  });
});

describe('되돌리기와 삭제', () => {
  test('이전 인덱스로 전환하고 전체 비교', async () => {
    setState([V1, V2], [V2]);
    await rollbackSearch(V1);
    expect(aliasOf).toEqual([V1]);
    expect(calls).toEqual(['switch', 'reconcile null']);
  });

  test('없는 인덱스로는 되돌리지 않음', async () => {
    await expect(rollbackSearch(V2)).rejects.toThrow('없는 인덱스');
    expect(aliasOf).toEqual([V1]);
  });

  test('쓰는 인덱스와 다른 이름은 삭제 거절', async () => {
    setState([V1, V2, 'orders'], [V2]);
    await expect(deleteOldIndex(V2)).rejects.toThrow('사용 중');
    await expect(deleteOldIndex('orders')).rejects.toThrow(
      '검색 인덱스가 아님'
    );
    await expect(deleteOldIndex('*')).rejects.toThrow('검색 인덱스가 아님');
    await deleteOldIndex(V1);
    expect([...indices]).toEqual([V2, 'orders']);
  });
});
