/** 장바구니 옵션 검증, 동시 담기 재시도 */
import 'reflect-metadata';
import { Prisma } from '@prisma/client';

const db = {
  item: { findUnique: jest.fn() },
  option_item: { findMany: jest.fn() },
  option_group: { findMany: jest.fn() }
};
const upsert = jest.fn();
jest.mock('../../src/config/prisma.config', () => ({
  prisma: {
    ...db,
    $transaction: (fn: (tx: unknown) => unknown) => fn({ cart: { upsert } })
  }
}));

import { computeOptionsHash } from '../../src/routes/cart/cart.model';
import { CartService } from '../../src/routes/cart/cart.service';
import { AddToCartDTO } from '../../src/routes/cart/dto/cart.req.dto';
import { validateOrThrow } from '../../src/middleware/validator';

// 상품별 옵션 그룹
const GROUPS: Record<string, Record<string, string[]>> = {
  x: { 사이즈: ['x-m', 'x-l'], 마킹: ['x-none'] },
  y: { 사이즈: ['y-m'] },
  z: {}
};
const ALL_OPTIONS = Object.values(GROUPS).flatMap((g) =>
  Object.values(g).flat()
);

const add = (itemId: string, optionItemIds: string[]) =>
  new CartService().addItemToCart(itemId, 'u1', { quantity: 1, optionItemIds });
const dbError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError(code, {
    code,
    clientVersion: '6.18.0'
  });

beforeEach(() => {
  jest.resetAllMocks();
  db.item.findUnique.mockImplementation(async ({ where }) =>
    GROUPS[where.item_id] ? { item_id: where.item_id } : null
  );
  db.option_item.findMany.mockImplementation(async ({ where }) =>
    ALL_OPTIONS.filter((id) => where.option_item_id.in.includes(id)).map(
      (option_item_id) => ({ option_item_id })
    )
  );
  db.option_group.findMany.mockImplementation(async ({ where }) =>
    Object.entries(GROUPS[where.item_id]).map(([name, ids]) => ({
      option_group_id: name,
      name,
      option_item: ids.map((option_item_id) => ({ option_item_id }))
    }))
  );
  upsert.mockResolvedValue({ cart_id: 'c1' });
});

describe('옵션 해시', () => {
  test('순서와 관계없이 같고, 옵션이 다르면 다름', () => {
    expect(computeOptionsHash(['a', 'b', 'c'])).toBe(
      computeOptionsHash(['c', 'a', 'b'])
    );
    expect(computeOptionsHash(['a', 'b'])).not.toBe(computeOptionsHash(['a']));
    expect(computeOptionsHash(['a,b'])).not.toBe(
      computeOptionsHash(['a', 'b'])
    );
  });
});

describe('옵션 검증', () => {
  test.each<[string, string, string[], number]>([
    ['다른 상품의 옵션 섞기', 'x', ['x-m', 'x-none', 'y-m'], 400],
    ['옵션 없는 상품에 보낸 옵션', 'z', ['x-m'], 400],
    ['다른 상품의 옵션만', 'x', ['y-m'], 400],
    ['그룹 누락', 'x', ['x-m'], 422],
    ['옵션을 고르지 않음', 'x', [], 422],
    ['같은 그룹에서 두 개', 'x', ['x-m', 'x-l', 'x-none'], 422],
    ['같은 옵션 두 번', 'x', ['x-m', 'x-m', 'x-none'], 422],
    ['없는 옵션', 'x', ['x-m', 'x-none', 'nothing'], 404],
    ['없는 상품', 'nothing', [], 404]
  ])('%s: 거절, 저장 안 함', async (_name, itemId, options, status) => {
    await expect(add(itemId, options)).rejects.toMatchObject({ status });
    expect(upsert).not.toHaveBeenCalled();
  });

  test.each<[string, string, string[]]>([
    ['그룹마다 하나씩', 'x', ['x-none', 'x-l']],
    ['옵션 없는 상품', 'z', []]
  ])('%s: 담김', async (_name, itemId, options) => {
    await expect(add(itemId, options)).resolves.toMatchObject({ cartId: 'c1' });
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  test('요청 본문: 빈 옵션 배열 허용, 없거나 형식이 틀리면 거절', async () => {
    const check = (body: object) => validateOrThrow(AddToCartDTO, body);
    await expect(
      check({ quantity: 1, optionItemIds: [] })
    ).resolves.toBeDefined();
    for (const body of [
      { quantity: 1 },
      { quantity: 1, optionItemIds: ['abc'] },
      { quantity: 0, optionItemIds: [] }
    ])
      await expect(check(body)).rejects.toMatchObject({ status: 400 });
  });
});

describe('동시 담기', () => {
  test('중복 오류면 한 번 더 시도', async () => {
    upsert.mockRejectedValueOnce(dbError('P2002'));
    await expect(add('z', [])).resolves.toMatchObject({ cartId: 'c1' });
    expect(upsert).toHaveBeenCalledTimes(2);
    // 두 번째도 수량 증가 포함
    expect(upsert.mock.calls[1][0].update).toEqual({
      quantity: { increment: 1 }
    });
  });

  test('두 번째도 중복이면 오류', async () => {
    upsert.mockRejectedValue(dbError('P2002'));
    await expect(add('z', [])).rejects.toMatchObject({ code: 'P2002' });
    expect(upsert).toHaveBeenCalledTimes(2);
  });

  test('다른 DB 오류는 그대로, 재시도 안 함', async () => {
    const error = dbError('P2003');
    upsert.mockRejectedValue(error);
    await expect(add('z', [])).rejects.toBe(error);
    expect(upsert).toHaveBeenCalledTimes(1);
  });
});
