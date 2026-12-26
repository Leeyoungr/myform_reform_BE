/**
 * 색인 정합성 통합 테스트
 * PostgreSQL·Redis·ES 필요 (npm run local:setup), API 서버는 끄고 실행
 */
import { readFileSync } from 'fs';
import dotenv from 'dotenv';
import { Client } from '@elastic/elasticsearch';
import { TcpProxy } from './tcpProxy';

jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));
jest.setTimeout(60_000);
dotenv.config({ quiet: true });

const INDEX = 'search_integration';
const TAG = `통합${Date.now().toString(36)}`;
const CATEGORY = { major: '의류', sub: '상의' };

// 앱의 ES 연결만 프록시 경유
const directNode = process.env.ELASTIC_NODE!;
const proxy = new TcpProxy(new URL(directNode));
const es = new Client({
  node: directNode,
  auth: { username: 'elastic', password: process.env.ELASTIC_PASSWORD! },
  headers: {
    accept: 'application/vnd.elasticsearch+json; compatible-with=8',
    'content-type': 'application/vnd.elasticsearch+json; compatible-with=8'
  },
  tls: { ca: readFileSync('certs/ca/ca.crt') }
});

let prisma: typeof import('../../src/config/prisma.config').default;
let queue: typeof import('../../src/worker/search.queue');
let worker: typeof import('../../src/worker/search.worker');
let reconcile: typeof import('../../src/worker/search.reconcile').reconcileSearchIndex;
let reform: import('../../src/routes/reform/reform.service').ReformService;
let profile: import('../../src/routes/profile/profile.service').ProfileService;
let ReformRepository: typeof import('../../src/routes/reform/reform.repository').ReformRepository;
let userId: string;
let ownerId: string;
let seq = 0;

const newTitle = () => `${TAG}-${++seq}`;

async function waitFor(check: () => Promise<boolean>, timeoutMs = 15_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`${timeoutMs}ms 안에 조건을 만족하지 못함`);
}

const getDoc = async (esId: string) => {
  const res = await es.get<{ title: string; imageUrl: string }>(
    { index: INDEX, id: esId },
    { ignore: [404] }
  );
  return res.found ? res._source : undefined;
};
const waitTitle = (esId: string, title: string, timeoutMs?: number) =>
  waitFor(async () => (await getDoc(esId))?.title === title, timeoutMs);
const waitGone = (esId: string, timeoutMs?: number) =>
  waitFor(async () => (await getDoc(esId)) === undefined, timeoutMs);
const waitIdle = (timeoutMs?: number) =>
  waitFor(async () => {
    const c = await queue.searchSyncQueue.getJobCounts(
      'waiting',
      'active',
      'delayed'
    );
    return c.waiting + c.active + c.delayed === 0;
  }, timeoutMs);

// ─── 쓰기 도우미 ───

const addRequest = (title: string) =>
  reform.addRequest({
    toCreateData: () => ({
      userId,
      title,
      contents: '통합 테스트',
      minBudget: 1000,
      maxBudget: 2000,
      dueDate: new Date(),
      category: CATEGORY,
      images: ['https://example.com/a.jpg']
    })
  } as any);
const editRequest = (requestId: string, data: object) =>
  reform.modifyRequest({
    toUpdateData: () => ({ userId, requestId, ...data })
  } as any);
const product = (title: string, extra: object = {}) =>
  ({
    toDto: () => ({
      ownerId,
      title,
      content: '통합 테스트',
      price: 1000,
      delivery: 0,
      category: CATEGORY,
      images: [{ content: 'https://example.com/a.jpg', photo_order: 1 }],
      ...extra
    })
  }) as any;

// Redis 쓰기만 거부 (읽기는 정상)
async function withRedisWriteRefused(fn: () => Promise<void>) {
  const redis = (await queue.searchReconcileQueue.client) as any;
  const [, original] = await redis.config('GET', 'maxmemory');
  await redis.config('SET', 'maxmemory', '1');
  try {
    await fn();
  } finally {
    await redis.config('SET', 'maxmemory', original);
  }
}

beforeAll(async () => {
  await proxy.start();
  process.env.ELASTIC_NODE = proxy.url;
  jest.spyOn(console, 'log').mockImplementation();
  jest.spyOn(console, 'error').mockImplementation();

  queue = await import('../../src/worker/search.queue');
  if ((await queue.searchSyncQueue.getWorkersCount()) > 0)
    throw new Error('다른 색인 워커가 실행 중입니다. API 서버를 끄세요.');

  prisma = (await import('../../src/config/prisma.config')).default;
  worker = await import('../../src/worker/search.worker');
  ({ reconcileSearchIndex: reconcile } =
    await import('../../src/worker/search.reconcile'));
  const { ReformService } =
    await import('../../src/routes/reform/reform.service');
  const { ProfileService } =
    await import('../../src/routes/profile/profile.service');
  ({ ReformRepository } =
    await import('../../src/routes/reform/reform.repository'));
  reform = new ReformService();
  profile = new ProfileService();
  userId = (await prisma.user.findFirstOrThrow()).user_id;
  ownerId = (await prisma.owner.findFirstOrThrow()).owner_id;

  // 첫 주기 실행 뒤 자동 대조 중지
  await waitFor(
    async () => (await queue.searchReconcileQueue.getCompletedCount()) > 0
  );
  await worker.searchReconcileWorker.close();
  await waitIdle(50_000);
});

afterAll(async () => {
  // 테스트 글 정리
  const where = { title: { startsWith: TAG } };
  const [items, proposals, requests] = await Promise.all([
    prisma.item.findMany({ where }),
    prisma.reform_proposal.findMany({ where }),
    prisma.reform_request.findMany({ where })
  ]);
  const itemIds = items.map((r) => r.item_id);
  const proposalIds = proposals.map((r) => r.reform_proposal_id);
  const requestIds = requests.map((r) => r.reform_request_id);
  await prisma.item_photo.deleteMany({ where: { item_id: { in: itemIds } } });
  await prisma.reform_proposal_photo.deleteMany({
    where: { reform_proposal_id: { in: proposalIds } }
  });
  await prisma.reform_request_photo.deleteMany({
    where: { reform_request_id: { in: requestIds } }
  });
  await prisma.item.deleteMany({ where });
  await prisma.reform_proposal.deleteMany({ where });
  await prisma.reform_request.deleteMany({ where });
  await reconcile();
  await waitIdle();

  await worker.searchWorker.close();
  await queue.searchSyncQueue.close();
  await queue.searchReconcileQueue.close();
  await prisma.$disconnect();
  await es.close();
  await (await import('../../src/config/elasticsearch')).esClient.close();
  await proxy.stop();
});

describe('쓰기 7가지 색인 반영', () => {
  test('요청서 등록·수정·삭제', async () => {
    const id = await addRequest(newTitle());
    await waitFor(async () => (await getDoc(`REQUEST_${id}`)) !== undefined);

    const edited = newTitle();
    await editRequest(id, { title: edited });
    await waitTitle(`REQUEST_${id}`, edited);

    await reform.deleteRequest(id, userId);
    await waitGone(`REQUEST_${id}`);
  });

  test('상품 등록·수정', async () => {
    const title = newTitle();
    await profile.addProduct('ITEM', product(title));
    const { item_id: id } = await prisma.item.findFirstOrThrow({
      where: { title }
    });
    await waitTitle(`ITEM_${id}`, title);

    const edited = newTitle();
    await profile.updateItem({
      toUpdateData: () => ({ ownerId, itemId: id, title: edited })
    } as any);
    await waitTitle(`ITEM_${id}`, edited);

    // 사진만 수정
    const image = 'https://example.com/item-new.jpg';
    await profile.updateItem({
      toUpdateData: () => ({ ownerId, itemId: id, images: [image] })
    } as any);
    await waitFor(async () => (await getDoc(`ITEM_${id}`))?.imageUrl === image);
  });

  test('제안서 등록·수정', async () => {
    const title = newTitle();
    await profile.addProduct('REFORM', product(title, { expectedWorking: 3 }));
    const { reform_proposal_id: id } =
      await prisma.reform_proposal.findFirstOrThrow({ where: { title } });
    await waitTitle(`PROPOSAL_${id}`, title);

    const edited = newTitle();
    await reform.modifyProposal({
      toUpdateData: () => ({ ownerId, proposalId: id, title: edited })
    } as any);
    await waitTitle(`PROPOSAL_${id}`, edited);
  });
});

describe('Redis가 쓰기를 거부할 때', () => {
  test('삭제는 성공하고, 대조 뒤 검색에서 사라짐', async () => {
    const title = newTitle();
    const id = await addRequest(title);
    await waitTitle(`REQUEST_${id}`, title);

    await withRedisWriteRefused(async () => {
      await expect(reform.deleteRequest(id, userId)).resolves.toContain('삭제');
    });
    expect(await getDoc(`REQUEST_${id}`)).toBeDefined();

    await reconcile();
    await waitGone(`REQUEST_${id}`);
  });

  test('등록은 성공하고, 대조 뒤 검색에 나옴', async () => {
    const title = newTitle();
    let id = '';
    await withRedisWriteRefused(async () => {
      id = await addRequest(title);
    });
    expect(await getDoc(`REQUEST_${id}`)).toBeUndefined();

    await reconcile();
    await waitTitle(`REQUEST_${id}`, title);
  });

  test('거부 중 대조가 실패해도 다음 대조가 채움', async () => {
    const title = newTitle();
    let id = '';
    await withRedisWriteRefused(async () => {
      id = await addRequest(title);
      await expect(reconcile()).rejects.toThrow();
    });
    await reconcile();
    await waitTitle(`REQUEST_${id}`, title);
  });
});

describe('ES가 멈췄을 때', () => {
  test('재시도 안에 돌아오면 자동 반영', async () => {
    const target = await addRequest(newTitle());
    await waitFor(
      async () => (await getDoc(`REQUEST_${target}`)) !== undefined
    );

    await proxy.stop();
    const title = newTitle();
    const id = await addRequest(title);
    await reform.deleteRequest(target, userId);
    await proxy.start();

    await waitTitle(`REQUEST_${id}`, title, 40_000);
    await waitGone(`REQUEST_${target}`, 40_000);
  });

  test('응답 없이 멈춰도 제한 시간 뒤 다시 시도해 반영', async () => {
    // 워커 연결을 살려 둔 상태에서 멈춤
    const before = newTitle();
    const warm = await addRequest(before);
    await waitTitle(`REQUEST_${warm}`, before);
    await waitIdle();

    proxy.freeze();
    const title = newTitle();
    let id = '';
    try {
      id = await addRequest(title);
      await new Promise((r) => setTimeout(r, 2000));
    } finally {
      proxy.thaw();
    }
    // 기본 제한 시간(30초)이면 실패
    await waitTitle(`REQUEST_${id}`, title, 20_000);
  });

  test('재시도를 다 써도 대조가 살림', async () => {
    const id = await addRequest(newTitle());
    await waitIdle();
    await reform.deleteRequest(id, userId);
    await waitIdle();
    // 지운 글이 색인에 남은 상태 + 실패로 끝난 작업
    await es.index({
      index: INDEX,
      id: `REQUEST_${id}`,
      document: { type: 'REQUEST', id, title: '남은 글' },
      refresh: true
    });
    await proxy.stop();
    await queue.searchSyncQueue.add(
      'last-try',
      { type: 'REQUEST', id, action: 'DELETE' },
      { attempts: 1 }
    );
    await waitFor(
      async () => (await queue.searchSyncQueue.getFailedCount()) > 0,
      30_000
    );
    await proxy.start();

    const result = await reconcile();
    expect(result.retried).toBeGreaterThan(0);
    await waitGone(`REQUEST_${id}`);
    await waitIdle();
    expect(await queue.searchSyncQueue.getFailedCount()).toBe(0);
  });
});

describe('대조', () => {
  test('큐를 거치지 않은 DB 수정도 트리거로 찾음', async () => {
    const id = await addRequest(newTitle());
    await waitIdle();
    // 겹침 구간 밖으로 이동 (트리거 끄고)
    await prisma.$transaction([
      prisma.$executeRaw`SET LOCAL session_replication_role = replica`,
      prisma.$executeRaw`UPDATE reform_request SET updated_at = '2020-01-01'
        WHERE reform_request_id = ${id}::uuid`
    ]);

    const title = newTitle();
    await prisma.$executeRaw`UPDATE reform_request SET title = ${title}
      WHERE reform_request_id = ${id}::uuid`;
    await reconcile();
    await waitTitle(`REQUEST_${id}`, title);
  });

  // 글 종류별 등록·사진만 수정·수정 시각 되돌리기
  const photoCases = {
    REQUEST: {
      add: () => addRequest(newTitle()),
      edit: (id: string, image: string) => editRequest(id, { images: [image] }),
      makeOld: (id: string) =>
        prisma.$executeRaw`UPDATE reform_request SET updated_at = '2020-01-01'
          WHERE reform_request_id = ${id}::uuid`
    },
    ITEM: {
      add: async () => {
        const title = newTitle();
        await profile.addProduct('ITEM', product(title));
        return (await prisma.item.findFirstOrThrow({ where: { title } }))
          .item_id;
      },
      edit: (id: string, image: string) =>
        profile.updateItem({
          toUpdateData: () => ({ ownerId, itemId: id, images: [image] })
        } as any),
      makeOld: (id: string) =>
        prisma.$executeRaw`UPDATE item SET updated_at = '2020-01-01'
          WHERE item_id = ${id}::uuid`
    },
    PROPOSAL: {
      add: async () => {
        const title = newTitle();
        await profile.addProduct(
          'REFORM',
          product(title, { expectedWorking: 3 })
        );
        return (
          await prisma.reform_proposal.findFirstOrThrow({ where: { title } })
        ).reform_proposal_id;
      },
      edit: (id: string, image: string) =>
        reform.modifyProposal({
          toUpdateData: () => ({ ownerId, proposalId: id, images: [image] })
        } as any),
      makeOld: (id: string) =>
        prisma.$executeRaw`UPDATE reform_proposal SET updated_at = '2020-01-01'
          WHERE reform_proposal_id = ${id}::uuid`
    }
  };

  test.each(['REQUEST', 'ITEM', 'PROPOSAL'] as const)(
    '%s: 사진만 바꾼 수정도 찾음',
    async (type) => {
      const { add, edit, makeOld } = photoCases[type];
      const id = await add();
      await waitIdle();
      await prisma.$transaction([
        prisma.$executeRaw`SET LOCAL session_replication_role = replica`,
        makeOld(id)
      ]);

      const image = 'https://example.com/new.jpg';
      await withRedisWriteRefused(async () => {
        await edit(id, image);
      });
      await reconcile();
      await waitFor(
        async () => (await getDoc(`${type}_${id}`))?.imageUrl === image
      );
    }
  );

  test('지난 대조 직전에 커밋된 수정도 찾음 (1분 겹침)', async () => {
    const id = await addRequest(newTitle());
    await reconcile();
    await waitIdle();

    const title = newTitle();
    await prisma.$transaction([
      prisma.$executeRaw`SET LOCAL session_replication_role = replica`,
      prisma.$executeRaw`UPDATE reform_request SET title = ${title},
        updated_at = (now() AT TIME ZONE 'UTC') - interval '30 seconds'
        WHERE reform_request_id = ${id}::uuid`
    ]);
    await reconcile();
    await waitTitle(`REQUEST_${id}`, title);
  });

  test('DB에 있는 글은 지우지 않음', async () => {
    await reconcile();
    await waitIdle();
    const dbCount =
      (await prisma.item.count()) +
      (await prisma.reform_proposal.count()) +
      (await prisma.reform_request.count());
    expect((await es.count({ index: INDEX })).count).toBe(dbCount);
  });

  test('대조 중에 200번 등록·삭제해도 어긋난 글 0건', async () => {
    let running = true;
    let rounds = 0;
    const loop = (async () => {
      while (running) {
        await reconcile();
        rounds++;
      }
    })();

    const kept: string[] = [];
    const removed: string[] = [];
    try {
      for (let i = 0; i < 200; i++) {
        const id = await addRequest(newTitle());
        if (i % 10 === 0) {
          kept.push(id);
        } else {
          await reform.deleteRequest(id, userId);
          removed.push(id);
        }
      }
    } finally {
      running = false;
      await loop;
    }
    await waitIdle(100_000);

    const found = await es.mget({
      index: INDEX,
      ids: [...kept, ...removed].map((id) => `REQUEST_${id}`)
    });
    const exists = found.docs.map((d) => 'found' in d && d.found);
    expect(rounds).toBeGreaterThan(1);
    expect(exists.slice(0, kept.length)).toEqual(kept.map(() => true));
    expect(exists.slice(kept.length)).toEqual(removed.map(() => false));
  }, 150_000);

  test('5분 주기로 등록됨', async () => {
    const [scheduler] = await queue.searchReconcileQueue.getJobSchedulers();
    expect(Number(scheduler.every)).toBe(5 * 60 * 1000);
  });

  test('Redis에 다시 연결되면 사라진 주기를 다시 등록', async () => {
    const { searchReconcileQueue } = queue;
    await searchReconcileQueue.removeJobScheduler('search-reconcile');
    expect(await searchReconcileQueue.getJobSchedulers()).toEqual([]);

    // 끊고 재연결 (끊긴 동안의 조회는 실패)
    (await searchReconcileQueue.client).disconnect(true);
    await waitFor(() =>
      searchReconcileQueue.getJobSchedulers().then(
        (schedulers) => schedulers.length === 1,
        () => false
      )
    );
  });
});

test('같은 작업을 두 번 처리해도 최신 문서 하나', async () => {
  const title = newTitle();
  const id = await addRequest(title);
  await queue.enqueueSearchSyncBulk([
    { type: 'REQUEST', id, action: 'UPSERT' },
    { type: 'REQUEST', id, action: 'UPSERT' }
  ]);
  await waitIdle();
  const res = await es.search({
    index: INDEX,
    query: { term: { id } }
  });
  expect(res.hits.hits.map((h: any) => h._source.title)).toEqual([title]);
});

describe('홈 최신순', () => {
  test('요청서: 예전 글을 고쳐도 등록순 유지', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push(await addRequest(newTitle()));
    await editRequest(ids[0], { title: newTitle() });

    const latest = await new ReformRepository().selectRequestLatest();
    expect(latest.map((r) => r.reform_request_id)).toEqual([
      ids[3],
      ids[2],
      ids[1]
    ]);
  });

  test('제안서: 예전 글을 고쳐도 등록순 유지', async () => {
    const titles = [newTitle(), newTitle(), newTitle(), newTitle()];
    for (const title of titles)
      await profile.addProduct(
        'REFORM',
        product(title, { expectedWorking: 3 })
      );
    const oldest = await prisma.reform_proposal.findFirstOrThrow({
      where: { title: titles[0] }
    });
    await reform.modifyProposal({
      toUpdateData: () => ({
        ownerId,
        proposalId: oldest.reform_proposal_id,
        title: newTitle()
      })
    } as any);

    const latest = await new ReformRepository().selectProposalLatest();
    expect(latest.map((r) => r.title)).toEqual([
      titles[3],
      titles[2],
      titles[1]
    ]);
  });
});
