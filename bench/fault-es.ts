/**
 * M3 ES 장애 복구: ES 컨테이너를 멈춘 동안 쓰기 50건을 보내고, 되살린 뒤 사람 개입 없이 ES에 반영되는지 봅니다.
 *
 *   npm run bench:fault-es -- --mode stop --down 60     # 연결 거부 (docker stop)
 *   npm run bench:fault-es -- --mode pause --down 300   # 응답 없음 (docker pause)
 *   npm run bench:fault-es -- --mode stop --down 300 --pattern sparse   # 장애 중 30초마다 요청서 1건
 *   옵션: --watch 900 (복구 후 관찰 시간, 초)  --interval 30 (확인 간격, 초)  --every 30 (sparse 간격, 초)
 *
 * 1. ES가 정상일 때 삭제 대상 요청서 10건을 미리 등록해 색인되게 둡니다.
 * 2. ES를 멈추고, 요청서 등록 30 · 상품 수정 10 · 요청서 삭제 10을 보냅니다.
 * 3. --down초가 지나면 ES를 되살리고, --watch초 동안 --interval초마다 50건의 반영 여부를 확인합니다.
 *    50건이 모두 반영되면 일찍 끝냅니다.
 * 4. 마지막으로 DB와 ES 전체를 비교합니다.
 *
 * --pattern sparse: 쓰기를 한꺼번에 보내지 않고 장애 동안 --every초마다 요청서를 1건씩 등록합니다.
 *   변경 전 워커는 동시성 1이고 작업 하나의 시도마다 ES 클라이언트 내부 재시도(약 5~10초)가 걸려서,
 *   한꺼번에 쌓인 작업은 장애가 끝날 때까지 재시도 횟수를 다 쓰지 못하고 버팁니다. 실제 트래픽처럼
 *   띄엄띄엄 들어오는 쓰기는 대기열이 없어 BullMQ 재시도 창(3회)만큼만 버티므로, 재시도 창 자체를 이 방식으로 잽니다.
 *
 * 측정 전에 npm run local:setup으로 상태를 맞추고, 측정마다 다시 돌리세요.
 */
import { parseArgs } from 'util';
import {
  api,
  assertServerUp,
  bodies,
  closeAll,
  compareDbEs,
  docker,
  DocType,
  esDocs,
  esHealthy,
  esId,
  now,
  prisma,
  round,
  runTag,
  saveResult,
  seedTokens,
  sleep,
  waitFor
} from './lib.js';
import { issueAccountToken } from '../scripts/issue-token.js';

const CONTAINER = 'myform-es';

interface Write {
  kind: '요청서 등록' | '상품 수정' | '요청서 삭제';
  type: DocType;
  id: string | null;
  title: string | null; // 등록·수정 후 기대 제목 (삭제는 null)
  status: number;
  ms: number;
  error?: string;
}

async function main() {
  const { values } = parseArgs({
    options: {
      mode: { type: 'string', default: 'stop' },
      down: { type: 'string', default: '60' },
      watch: { type: 'string', default: '900' },
      interval: { type: 'string', default: '30' },
      pattern: { type: 'string', default: 'burst' },
      every: { type: 'string', default: '30' }
    }
  });
  const pattern = values.pattern as 'burst' | 'sparse';
  if (pattern !== 'burst' && pattern !== 'sparse') throw new Error('--pattern은 burst 또는 sparse입니다.');
  const everyMs = Number(values.every) * 1000;
  const mode = values.mode as 'stop' | 'pause';
  if (mode !== 'stop' && mode !== 'pause') throw new Error('--mode는 stop 또는 pause입니다.');
  const downMs = Number(values.down) * 1000;
  const watchMs = Number(values.watch) * 1000;
  const intervalMs = Number(values.interval) * 1000;

  await assertServerUp();
  if (!(await esHealthy())) throw new Error('ES가 정상 상태가 아닙니다.');
  const tag = runTag();
  const { user } = await seedTokens();

  // 상품 수정 대상: 시드 상품 10개와 그 주인 리폼러의 토큰
  const items = await prisma.item.findMany({
    where: { owner: { status: 'APPROVED' } },
    orderBy: { item_id: 'asc' },
    take: 10,
    select: { item_id: true, owner: { select: { email: true } } }
  });
  const ownerTokens = new Map<string, string>();
  for (const it of items) {
    const email = it.owner.email!;
    if (!ownerTokens.has(email)) ownerTokens.set(email, (await issueAccountToken(prisma, 'reformer', email, '2h')).token);
  }

  // 삭제 대상: ES가 정상일 때 요청서 10건을 등록하고 색인될 때까지 기다림
  console.log('준비: 삭제 대상 요청서 10건 등록');
  const toDelete: string[] = [];
  for (let k = 1; k <= 10; k++) {
    const res = await api('POST', '/reform/request', { token: user.token, body: bodies.request(`M3 삭제대상 ${tag}-${k}`) });
    if (!res.ok) throw new Error(`준비 단계 요청서 등록 실패: ${res.status}`);
    toDelete.push(res.json.success);
  }
  const indexedBefore = await waitFor(async () => {
    const docs = await esDocs(toDelete.map((id) => esId('REQUEST', id)));
    return [...docs.values()].every((d) => d.found);
  }, 15_000, 200);

  // 장애 시작
  console.log(`\nES ${mode} (${values.down}초, ${pattern === 'sparse' ? `${values.every}초마다 1건` : '쓰기 50건 한꺼번에'})`);
  const t0 = now();
  docker(mode, CONTAINER);
  const writes: Write[] = [];
  const record = (w: Write) => writes.push(w);

  if (pattern === 'sparse') {
    // 장애 시간 동안 --every초마다 요청서 1건 (마지막 쓰기는 복구 --every초 전)
    const count = Math.max(1, Math.floor(downMs / everyMs));
    for (let k = 1; k <= count; k++) {
      const title = `M3 띄엄 ${tag}-${k}`;
      const res = await api('POST', '/reform/request', { token: user.token, body: bodies.request(title), timeoutMs: 15_000 });
      record({ kind: '요청서 등록', type: 'REQUEST', id: res.ok ? res.json.success : null, title, status: res.status, ms: res.ms, error: res.error });
      const next = t0 + k * everyMs;
      if (k < count && next > now()) await sleep(next - now());
    }
  } else {
    for (let k = 1; k <= 30; k++) {
      const title = `M3 등록 ${tag}-${k}`;
      const res = await api('POST', '/reform/request', { token: user.token, body: bodies.request(title), timeoutMs: 15_000 });
      record({ kind: '요청서 등록', type: 'REQUEST', id: res.ok ? res.json.success : null, title, status: res.status, ms: res.ms, error: res.error });
    }
    for (let k = 0; k < items.length; k++) {
      const title = `M3 수정 ${tag}-${k + 1}`;
      const token = ownerTokens.get(items[k].owner.email!)!;
      const res = await api('PATCH', `/profile/item/${items[k].item_id}`, { token, body: { title }, timeoutMs: 15_000 });
      record({ kind: '상품 수정', type: 'ITEM', id: items[k].item_id, title, status: res.status, ms: res.ms, error: res.error });
    }
    for (const id of toDelete) {
      const res = await api('DELETE', `/reform/request/${id}`, { token: user.token, timeoutMs: 15_000 });
      record({ kind: '요청서 삭제', type: 'REQUEST', id, title: null, status: res.status, ms: res.ms, error: res.error });
    }
  }
  const writesDoneSec = round((now() - t0) / 1000, 1);
  console.log(`쓰기 ${writes.length}건 완료 (${writesDoneSec}초), 성공 ${writes.filter((w) => w.status >= 200 && w.status < 300).length}건`);

  // 등록 API가 실패했어도 DB에 저장됐을 수 있으니 DB로 ID를 다시 찾습니다.
  for (const w of writes) {
    if (w.kind === '요청서 등록' && !w.id) {
      const row = await prisma.reform_request.findFirst({ where: { title: w.title! }, select: { reform_request_id: true } });
      w.id = row?.reform_request_id ?? null;
    }
  }

  const remaining = downMs - (now() - t0);
  if (remaining > 0) await sleep(remaining);

  // 복구
  docker(mode === 'stop' ? 'start' : 'unpause', CONTAINER);
  const restoreAt = now();
  const healthyAfterMs = await waitFor(esHealthy, 180_000, 1000);
  if (healthyAfterMs === null) throw new Error('ES가 3분 안에 살아나지 않았습니다.');
  console.log(`ES 복구 (${round(healthyAfterMs / 1000, 1)}초 후 정상)`);

  // DB에 실제로 적용된 쓰기만 기대값으로 삼습니다.
  const expectations: { esId: string; title: string | null; deleted: boolean; kind: Write['kind'] }[] = [];
  for (const w of writes) {
    if (!w.id) continue;
    if (w.kind === '요청서 삭제') {
      const row = await prisma.reform_request.findUnique({ where: { reform_request_id: w.id }, select: { reform_request_id: true } });
      if (!row) expectations.push({ esId: esId('REQUEST', w.id), title: null, deleted: true, kind: w.kind });
    } else if (w.kind === '요청서 등록') {
      const row = await prisma.reform_request.findUnique({ where: { reform_request_id: w.id }, select: { title: true } });
      if (row) expectations.push({ esId: esId('REQUEST', w.id), title: row.title, deleted: false, kind: w.kind });
    } else {
      const row = await prisma.item.findUnique({ where: { item_id: w.id }, select: { title: true } });
      if (row?.title === w.title) expectations.push({ esId: esId('ITEM', w.id), title: row.title, deleted: false, kind: w.kind });
    }
  }

  const countReflected = async () => {
    const docs = await esDocs(expectations.map((e) => e.esId));
    const byKind: Record<string, number> = {};
    let n = 0;
    for (const e of expectations) {
      const d = docs.get(e.esId);
      const ok = e.deleted ? d?.found === false : d?.found === true && d.title === e.title;
      if (ok) {
        n++;
        byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
      }
    }
    return { n, byKind };
  };

  const timeline: { sec: number; reflected: number }[] = [];
  let allReflectedSec: number | null = null;
  let last = { n: 0, byKind: {} as Record<string, number> };
  for (;;) {
    const sec = round((now() - restoreAt) / 1000, 1);
    last = await countReflected();
    timeline.push({ sec, reflected: last.n });
    console.log(`  복구 후 ${String(sec).padStart(6)}초: ${last.n} / ${expectations.length} 반영`);
    if (last.n === expectations.length) {
      allReflectedSec = sec;
      break;
    }
    if (now() - restoreAt >= watchMs) break;
    await sleep(Math.min(intervalMs, watchMs - (now() - restoreAt)));
  }

  const finalCompare = await compareDbEs();
  const ok = writes.filter((w) => w.status >= 200 && w.status < 300).length;
  const result = {
    mode,
    pattern,
    ...(pattern === 'sparse' ? { everySec: Number(values.every) } : {}),
    downSec: Number(values.down),
    watchSec: Number(values.watch),
    intervalSec: Number(values.interval),
    tag,
    precondition: { deleteTargetsIndexedBeforeOutage: indexedBefore !== null },
    writes: {
      total: writes.length,
      ok,
      successRate: round(ok / writes.length),
      doneWithinSec: writesDoneSec,
      byKind: Object.fromEntries(
        (['요청서 등록', '상품 수정', '요청서 삭제'] as const).filter((k) => writes.some((w) => w.kind === k)).map((k) => {
          const ws = writes.filter((w) => w.kind === k);
          return [k, { total: ws.length, ok: ws.filter((w) => w.status >= 200 && w.status < 300).length }];
        })
      ),
      failures: writes.filter((w) => !(w.status >= 200 && w.status < 300)).map((w) => ({ kind: w.kind, status: w.status, error: w.error }))
    },
    esHealthyAfterRestoreSec: round(healthyAfterMs / 1000, 1),
    appliedInDb: expectations.length,
    autoReflected: last.n,
    autoReflectRate: expectations.length ? round(last.n / expectations.length) : null,
    reflectedByKind: last.byKind,
    allReflectedAfterSec: allReflectedSec,
    timeline,
    finalDbEsMismatch: finalCompare
  };
  const suffix = pattern === 'sparse' ? '_sparse' : '';
  console.log(
    `\nM3 (${mode} ${values.down}초${pattern === 'sparse' ? ' 띄엄띄엄' : ''}): 쓰기 성공률 ${result.writes.successRate}, 자동 반영 ${last.n}/${expectations.length}` +
      `, 전부 반영 ${allReflectedSec === null ? '안 됨' : `${allReflectedSec}초`}, 최종 불일치 ${finalCompare.total}건`
  );
  saveResult(`M3_${mode}_${values.down}s${suffix}`, result);
  await closeAll();
}

main().catch(async (err) => {
  console.error(err);
  // 실패해도 ES는 되살려 둡니다.
  try {
    docker('unpause', CONTAINER);
  } catch {}
  try {
    docker('start', CONTAINER);
  } catch {}
  await closeAll();
  process.exit(1);
});
