/**
 * 검색 인덱스 통합 테스트 (사전, 동의어, 무중단 재색인)
 * 로컬 검색 인덱스를 지우고 다시 만듦
 * PostgreSQL·Redis·ES 필요 (npm run local:setup), API 서버는 끄고 실행
 */
import { execFile } from 'child_process';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { api, signToken, sleep, startServer } from './apiServer';

jest.setTimeout(120_000);
dotenv.config({ quiet: true });

const ALIAS = 'search_integration';
const TAG = `재색인${Date.now().toString(36)}`;

const prisma = new PrismaClient();
let es: (typeof import('../../src/config/elasticsearch'))['esClient'];
let stopServer: (() => Promise<void>) | undefined;
let token: string;

const script = (file: string, ...args: string[]) =>
  new Promise<{ code: number; output: string }>((resolve) =>
    execFile(
      process.execPath,
      ['--import', 'tsx', `scripts/${file}.ts`, ...args],
      (error, stdout, stderr) =>
        resolve({ code: error ? 1 : 0, output: stdout + stderr })
    )
  );
const run = async (file: string, ...args: string[]) => {
  const { code, output } = await script(file, ...args);
  if (code !== 0) throw new Error(output);
  return output;
};

const versions = async () =>
  Object.keys(await es.indices.get({ index: `${ALIAS}_v*` })).sort();
const target = async () =>
  Object.keys(await es.indices.getAlias({ name: ALIAS }));
async function deleteAll() {
  const names = await versions();
  if (names.length) await es.indices.delete({ index: names });
  if (await es.indices.exists({ index: ALIAS }))
    await es.indices.delete({ index: ALIAS });
}

const dbCount = async () =>
  (await prisma.item.count()) +
  (await prisma.reform_proposal.count()) +
  (await prisma.reform_request.count());
const esCount = async () => {
  await es.indices.refresh({ index: ALIAS });
  return (await es.count({ index: ALIAS })).count;
};
async function waitFor(check: () => Promise<boolean>, timeout = 60_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(200);
  }
  throw new Error('시간 안에 반영되지 않음');
}

const addRequest = async (title: string) => {
  const res = await api('POST', '/reform/request', token, {
    images: ['https://example.com/a.jpg'],
    title,
    contents: '통합 테스트',
    minBudget: 1000,
    maxBudget: 2000,
    dueDate: new Date().toISOString(),
    category: { major: '의류', sub: '상의' }
  });
  expect(res.status).toBe(200);
  return res.json.success as string;
};
const removeRequest = async (id: string) =>
  expect((await api('DELETE', `/reform/request/${id}`, token)).status).toBe(
    200
  );
const search = (query: string) =>
  api('GET', `/search?${new URLSearchParams({ type: 'REQUEST', query })}`);
const inIndex = async (id: string) =>
  es.exists({ index: ALIAS, id: `REQUEST_${id}` });

const tokens = async (text: string, analyzer = 'reform_index') =>
  (await es.indices.analyze({ index: ALIAS, analyzer, text })).tokens!.map(
    (t) => t.token
  );

beforeAll(async () => {
  // 인덱스를 지우는 테스트라 로컬만 허용
  if (!/localhost|127\.0\.0\.1/.test(process.env.ELASTIC_NODE ?? ''))
    throw new Error('로컬 ES에서만 실행');
  es = (await import('../../src/config/elasticsearch')).esClient;
  token = signToken({
    id: (await prisma.user.findFirstOrThrow()).user_id,
    role: 'user'
  });
});

afterAll(async () => {
  const where = { title: { startsWith: TAG } };
  const rows = await prisma.reform_request.findMany({ where });
  await prisma.reform_request_photo.deleteMany({
    where: { reform_request_id: { in: rows.map((r) => r.reform_request_id) } }
  });
  await prisma.reform_request.deleteMany({ where });
  await stopServer?.();
  await run('es-sync'); // 지운 글 반영
  await prisma.$disconnect();
  await es.close();
});

describe('인덱스 만들기 (서버 꺼짐)', () => {
  test('별칭이 아닌 이전 인덱스: es:sync는 안내, es:reindex는 전환', async () => {
    await deleteAll();
    await es.indices.create({ index: ALIAS });

    const sync = await script('es-sync');
    expect(sync.code).toBe(1);
    expect(sync.output).toContain('es:reindex');

    await run('reindex');
    expect(await target()).toEqual([`${ALIAS}_v1`]);
    expect(await esCount()).toBe(await dbCount());
  });

  test('빈 ES: es:sync가 인덱스와 별칭을 만들고 문서 수가 DB와 같음', async () => {
    await deleteAll();
    await run('es-sync');
    expect(await target()).toEqual([`${ALIAS}_v1`]);
    expect(await esCount()).toBe(await dbCount());
  });
});

describe('분석기', () => {
  test.each(['와펜', '리폼', '레플리카', '맨유', '맨시티'])(
    '%s: 나뉘지 않음',
    async (word) => expect(await tokens(word)).toEqual([word])
  );

  test('조사·어미 제거, 대소문자 통일', async () => {
    expect(await tokens('유니폼을')).toEqual(await tokens('유니폼'));
    expect(await tokens('리폼했어요')).toEqual(await tokens('리폼'));
    expect(await tokens('LG')).toEqual(await tokens('lg'));
  });

  test('등록한 동의어 규칙이 모두 적용됨', async () => {
    // ES는 해석하지 못한 규칙을 오류 없이 건너뜀
    const { synonymRules } = await import('../../src/search/dictionary');
    for (const { id, synonyms } of synonymRules()) {
      const terms = synonyms.split(',').map((t) => t.trim());
      const sets = await Promise.all(
        terms.map(async (t) => [...(await tokens(t, 'reform_search'))].sort())
      );
      expect([id, ...sets]).toEqual([id, ...sets.map(() => sets[0])]);
    }
  });
});

describe('서버 실행 중', () => {
  beforeAll(async () => {
    stopServer = await startServer();
  });

  test("'저지'를 검색하면 '유니폼' 글이 나옴", async () => {
    const id = await addRequest(`${TAG} 유니폼`);
    await waitFor(() => inIndex(id));
    const { json } = await search(`${TAG} 저지`);
    expect(json.success.results[0].id).toBe(id);
  });

  test('재색인 중 검색 오류 0건, 등록·삭제 유실 0건', async () => {
    const [before] = await target();
    const kept: string[] = [];
    const removed: string[] = [];
    const statuses: number[] = [];
    let running = true;

    const searching = Promise.all(
      Array.from({ length: 4 }, async () => {
        while (running) statuses.push((await search('유니폼')).status);
      })
    );
    const writing = (async () => {
      for (let i = 0; running; i++) {
        const id = await addRequest(`${TAG} ${i}`);
        if (i % 2) {
          await removeRequest(id);
          removed.push(id);
        } else kept.push(id);
      }
    })();

    try {
      await sleep(1000);
      await run('reindex');
      await sleep(1000);
    } finally {
      running = false;
      await Promise.all([searching, writing]);
    }

    const [after] = await target();
    expect(after).not.toBe(before);
    expect(statuses.length).toBeGreaterThan(50);
    expect(statuses.filter((s) => s !== 200)).toEqual([]);

    await waitFor(async () => (await esCount()) === (await dbCount()));
    for (const id of kept) expect([id, await inIndex(id)]).toEqual([id, true]);
    for (const id of removed)
      expect([id, await inIndex(id)]).toEqual([id, false]);
  });

  test('재색인이 실패하면 별칭과 이전 인덱스가 그대로', async () => {
    const before = [await target(), await versions()];
    const { reindexSearch } = await import('../../src/search/reindex');
    const { buildIndexDefinition } =
      await import('../../src/search/indexDefinition');
    const definition = buildIndexDefinition();
    // 정의에 없는 필드를 거절해 색인 실패
    definition.mappings!.dynamic = 'strict';
    await expect(reindexSearch(definition)).rejects.toThrow('색인 실패');

    expect([await target(), await versions()]).toEqual(before);
    expect((await search('유니폼')).status).toBe(200);

    const queue = await import('../../src/worker/search.queue');
    await queue.searchSyncQueue.close();
    await queue.searchReconcileQueue.close();
  });

  test('이전 인덱스로 되돌려도 그동안 쓴 글이 있음', async () => {
    const [current] = await target();
    const previous = (await versions()).find((name) => name !== current)!;
    const id = await addRequest(`${TAG} 되돌리기`);
    await waitFor(() => inIndex(id));

    await run('reindex', '--rollback', previous);
    expect(await target()).toEqual([previous]);
    await waitFor(() => inIndex(id));
    await waitFor(async () => (await esCount()) === (await dbCount()));

    // 쓰는 인덱스는 삭제 거절
    expect((await script('reindex', '--delete', previous)).code).toBe(1);
    await run('reindex', '--delete', current);
    expect(await versions()).toEqual([previous]);
  });
});
