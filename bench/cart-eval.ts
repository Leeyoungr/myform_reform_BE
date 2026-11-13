/**
 * M7 장바구니 정합성
 *
 *   npm run bench:cart
 *
 * 1. 동시성: 같은 사용자·상품·옵션을 동시에 50번 담고(k6), 에러 응답 수, 장바구니 행 수(1이어야 함),
 *    최종 수량(50이어야 함)을 DB에서 확인합니다.
 * 2. 옵션 검증: 아래 경우를 차례로 보내 거절(4xx)되는지, 장바구니에 들어갔는지 봅니다.
 *    - 정상 (대조군): 상품 X의 옵션 그룹마다 하나씩
 *    - 다른 상품 옵션 섞기: X의 옵션을 모두 고른 뒤 다른 상품 Y의 옵션을 하나 더
 *    - 그룹 누락: X의 사이즈만
 *    - 그룹 중복: X의 사이즈 두 개 + 마킹
 *    - 옵션 그룹이 없는 상품 Z에 옵션 ID를 보냄
 * 시드의 user01 장바구니를 비우고 시작합니다.
 */
import { spawn } from 'child_process';
import { readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { parseArgs } from 'util';
import { API, api, assertServerUp, closeAll, prisma, round, saveResult, seedTokens } from './lib.js';

async function clearCart(userId: string) {
  await prisma.cart.deleteMany({ where: { user_id: userId } }); // cart_option은 ON DELETE CASCADE
}

async function cartRows(userId: string, itemId: string) {
  return prisma.cart.findMany({ where: { user_id: userId, item_id: itemId }, select: { quantity: true } });
}

async function pickItems() {
  const withGroups = await prisma.item.findMany({
    orderBy: { item_id: 'asc' },
    select: { item_id: true, option_group: { select: { name: true, option_item: { select: { option_item_id: true, name: true } } } } }
  });
  const x = withGroups.find((i) => i.option_group.length === 2)!;
  const y = withGroups.find((i) => i.item_id !== x.item_id && i.option_group.length >= 1)!;
  const z = withGroups.find((i) => i.option_group.length === 0)!;
  const opt = (item: typeof x, group: string, name: string) =>
    item.option_group.find((g) => g.name === group)!.option_item.find((o) => o.name === name)!.option_item_id;
  return {
    x: x.item_id,
    y: y.item_id,
    z: z.item_id,
    xSizeM: opt(x, '사이즈', 'M'),
    xSizeL: opt(x, '사이즈', 'L'),
    xNoMarking: opt(x, '마킹 추가', '없음'),
    ySizeM: opt(y, '사이즈', 'M')
  };
}

function runK6(env: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn('k6', ['run', '--quiet', 'bench/k6/cart-concurrency.js'], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'inherit', 'inherit']
    });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

async function main() {
  const { values } = parseArgs({ options: { n: { type: 'string', default: '50' } } });
  const n = Number(values.n);
  await assertServerUp();
  const { user } = await seedTokens();
  const ids = await pickItems();

  // 1. 동시 담기
  await clearCart(user.id);
  const out = join(tmpdir(), `myform-k6-cart-${process.pid}.json`);
  const options = [ids.xSizeM, ids.xNoMarking];
  console.log(`[M7] 동시 담기 ${n}회 (상품 ${ids.x})`);
  const code = await runK6({ API, N: String(n), TOKEN: user.token, ITEM_ID: ids.x, OPTIONS: JSON.stringify(options), SUMMARY_OUT: out });
  if (code !== 0) throw new Error(`k6가 ${code}로 종료했습니다.`);
  const summary = JSON.parse(readFileSync(out, 'utf8'));
  rmSync(out, { force: true });
  const count = (name: string) => summary.metrics[name]?.values?.count ?? 0;
  const rows = await cartRows(user.id, ids.x);
  const concurrency = {
    requests: n,
    status: { '2xx': count('status_2xx'), '4xx': count('status_4xx'), '5xx': count('status_5xx'), other: count('status_other') },
    errors: n - count('status_2xx'),
    cartRows: rows.length,
    finalQuantity: rows.reduce((q, r) => q + r.quantity, 0),
    latencyMs: {
      p50: round(summary.metrics.http_req_duration.values.med, 1),
      p95: round(summary.metrics.http_req_duration.values['p(95)'], 1)
    }
  };
  console.log(`  에러 ${concurrency.errors}건 (${JSON.stringify(concurrency.status)}), 장바구니 행 ${concurrency.cartRows}, 최종 수량 ${concurrency.finalQuantity}`);

  // 2. 옵션 검증
  const cases = [
    { name: '정상 (대조군)', itemId: ids.x, options: [ids.xSizeM, ids.xNoMarking], shouldReject: false },
    { name: '다른 상품 옵션 섞기', itemId: ids.x, options: [ids.xSizeM, ids.xNoMarking, ids.ySizeM], shouldReject: true },
    { name: '그룹 누락', itemId: ids.x, options: [ids.xSizeM], shouldReject: true },
    { name: '그룹 중복 선택', itemId: ids.x, options: [ids.xSizeM, ids.xSizeL, ids.xNoMarking], shouldReject: true },
    { name: '옵션 없는 상품에 옵션', itemId: ids.z, options: [ids.xSizeM], shouldReject: true }
  ];
  const validation = [];
  for (const c of cases) {
    await clearCart(user.id);
    const res = await api('POST', `/cart/${c.itemId}`, { token: user.token, body: { quantity: 1, optionItemIds: c.options } });
    const added = (await cartRows(user.id, c.itemId)).length > 0;
    const rejected = res.status >= 400 && res.status < 500;
    const pass = c.shouldReject ? rejected && !added : res.ok && added;
    validation.push({ case: c.name, shouldReject: c.shouldReject, status: res.status, addedToCart: added, pass, reason: res.ok ? null : res.json?.error?.reason ?? null });
    console.log(`  ${pass ? '✅' : '❌'} ${c.name.padEnd(14)} ${res.status}  장바구니 ${added ? '들어감' : '안 들어감'}`);
  }
  await clearCart(user.id);

  saveResult('M7', {
    items: { withTwoGroups: ids.x, otherItem: ids.y, withoutGroups: ids.z },
    concurrency,
    validation,
    otherItemOptionRejected: validation.find((v) => v.case === '다른 상품 옵션 섞기')!.pass
  });
  await closeAll();
}

main().catch(async (err) => {
  console.error(err);
  await closeAll();
  process.exit(1);
});
