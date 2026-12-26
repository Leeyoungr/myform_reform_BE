/**
 * 장바구니 통합 테스트 (실제 서버 프로세스에 HTTP 요청)
 * PostgreSQL·Redis·ES 필요 (npm run local:setup), API 서버는 끄고 실행
 */
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { api, signToken, sleep, startServer } from './apiServer';

jest.setTimeout(60_000);
dotenv.config({ quiet: true });

const prisma = new PrismaClient();
let stopServer: (() => Promise<void>) | undefined;
let userId: string;
let token: string;
// 그룹 2개, 다른 상품, 옵션 없는 상품
let x: { id: string; groups: string[][] };
let y: { id: string; groups: string[][] };
let z: string;

const add = (itemId: string, optionItemIds: string[], quantity = 1) =>
  api('POST', `/cart/${itemId}`, token, { quantity, optionItemIds });
const rows = () =>
  prisma.cart.findMany({
    where: { user_id: userId },
    include: { cart_option: true }
  });
const clear = () => prisma.cart.deleteMany({ where: { user_id: userId } });

beforeAll(async () => {
  stopServer = await startServer();
  // 전용 사용자
  userId = (
    await prisma.user.create({
      data: { nickname: `장바구니${Date.now().toString(36)}` }
    })
  ).user_id;
  token = signToken({ id: userId, role: 'user' });

  const items = await prisma.item.findMany({
    orderBy: { item_id: 'asc' },
    include: { option_group: { include: { option_item: true } } }
  });
  const pick = (count: (groups: number) => boolean, except?: string) => {
    const item = items.find(
      (i) => count(i.option_group.length) && i.item_id !== except
    )!;
    const groups = item.option_group.map((g) =>
      g.option_item.map((o) => o.option_item_id)
    );
    return { id: item.item_id, groups };
  };
  x = pick((n) => n === 2);
  y = pick((n) => n >= 1, x.id);
  z = pick((n) => n === 0).id;
}, 60_000);

beforeEach(clear);

afterAll(async () => {
  if (userId) {
    await clear();
    await prisma.user.delete({ where: { user_id: userId } });
  }
  await prisma.$disconnect();
  await stopServer?.();
});

test.each([1, 2, 3, 4, 5])(
  '동시에 50번 담기 (%i/5): 오류 0건, 1행, 수량 50',
  async () => {
    const options = x.groups.map((g) => g[0]);
    // 옵션 순서를 섞어도 같은 행
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        add(x.id, i % 2 ? options : [...options].reverse())
      )
    );
    expect(results.map((r) => r.status)).toEqual(Array(50).fill(201));

    const saved = await rows();
    expect(saved).toHaveLength(1);
    expect(saved[0].quantity).toBe(50);
    expect(saved[0].cart_option).toHaveLength(options.length);
  }
);

test('담을 행이 6초 잠겨도 동시에 담은 50건 모두 성공', async () => {
  const options = x.groups.map((g) => g[0]);
  expect((await add(x.id, options)).status).toBe(201);

  // 담을 행을 잠가 둠 (Prisma 트랜잭션 제한 시간 5초보다 길게)
  const lock = prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM cart
        WHERE user_id = ${userId}::uuid FOR UPDATE`;
      await sleep(6000);
    },
    { timeout: 20_000 }
  );
  await sleep(200);
  const results = await Promise.all(
    Array.from({ length: 50 }, () => add(x.id, options))
  );
  await lock;

  expect(results.map((r) => r.status)).toEqual(Array(50).fill(201));
  expect((await rows()).map((r) => r.quantity)).toEqual([51]);
});

test('옵션이 다르면 다른 행', async () => {
  const [size, marking] = x.groups;
  expect((await add(x.id, [size[0], marking[0]], 2)).status).toBe(201);
  expect((await add(x.id, [size[1], marking[0]])).status).toBe(201);
  expect((await rows()).map((r) => r.quantity).sort()).toEqual([1, 2]);
});

test('잘못된 옵션은 거절하고 행을 남기지 않음', async () => {
  const valid = x.groups.map((g) => g[0]);
  const cases: [string, string, string[], number][] = [
    ['다른 상품의 옵션', x.id, [...valid, y.groups[0][0]], 400],
    ['옵션 없는 상품에 옵션', z, [valid[0]], 400],
    ['그룹 누락', x.id, [valid[0]], 422],
    ['옵션을 고르지 않음', x.id, [], 422],
    ['같은 그룹에서 두 개', x.id, [...valid, x.groups[0][1]], 422],
    ['같은 옵션 두 번', x.id, [...valid, valid[0]], 422]
  ];
  for (const [name, itemId, options, status] of cases)
    expect([name, (await add(itemId, options)).status]).toEqual([name, status]);
  expect(await rows()).toEqual([]);
});

test('옵션 없는 상품은 빈 배열로 담김', async () => {
  expect((await add(z, [])).status).toBe(201);
  expect((await add(z, [])).status).toBe(201);
  const saved = await rows();
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ item_id: z, quantity: 2, cart_option: [] });
});
