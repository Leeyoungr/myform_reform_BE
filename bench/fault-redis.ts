/**
 * M4 큐 등록 실패 (이중 쓰기)
 *
 *   npm run bench:fault-redis -- --method a            # 권장: Redis 쓰기만 거부시키기
 *   npm run bench:fault-redis -- --method a --after 360
 *   npm run bench:fault-redis -- --method b            # 참고: Redis 컨테이너 중지
 *
 * 방법 A: 인증 미들웨어가 요청마다 Redis를 읽기 때문에 Redis를 통째로 멈추면 DB 저장 전에 인증에서 막힙니다.
 *   그래서 maxmemory를 현재 사용량보다 작게 잡아 쓰기만 거부시킵니다(noeviction 정책에서 읽기는 통과).
 *   요청서 20건을 보내 응답 코드, DB 저장 건수, ES 반영 건수를 기록하고, 한도를 되돌린 뒤
 *   --after초(기본 360초, 대사 주기 5분보다 길게)를 기다려 다시 확인합니다.
 * 방법 B: Redis 컨테이너를 멈추고 인증이 필요한 API와 필요 없는 API를 각각 보내, Redis가 인증의
 *   단일 장애 지점인지 기록합니다. 되살린 뒤 늦게 처리된 요청이 있는지도 봅니다.
 */
import { execFileSync } from 'child_process';
import { parseArgs } from 'util';
import {
  api,
  assertServerUp,
  bodies,
  closeAll,
  docker,
  esDocs,
  esId,
  prisma,
  runTag,
  saveResult,
  seedTokens,
  sleep,
  waitFor
} from './lib.js';

const CONTAINER = 'myform-redis';

function redisCli(...args: string[]): string {
  return execFileSync(
    'docker',
    ['exec', CONTAINER, 'redis-cli', '-a', process.env.REDIS_PASSWORD ?? '', '--no-auth-warning', ...args],
    { encoding: 'utf8' }
  ).trim();
}

function usedMemory(): number {
  const info = redisCli('INFO', 'memory');
  return Number(/used_memory:(\d+)/.exec(info)![1]);
}

async function dbRowsWithTitles(titles: string[]) {
  return prisma.reform_request.findMany({ where: { title: { in: titles } }, select: { reform_request_id: true, title: true } });
}

async function esReflected(ids: string[]) {
  const docs = await esDocs(ids.map((id) => esId('REQUEST', id)));
  return [...docs.values()].filter((d) => d.found).length;
}

async function methodA(afterSec: number) {
  const tag = runTag();
  const { user } = await seedTokens();
  const original = redisCli('CONFIG', 'GET', 'maxmemory').split('\n')[1];
  const used = usedMemory();
  const limit = Math.floor(used * 0.9);
  console.log(`Redis used_memory ${used}B → maxmemory ${limit}B로 제한 (원래 ${original})`);

  const sent: { title: string; status: number; ms: number; error?: string }[] = [];
  redisCli('CONFIG', 'SET', 'maxmemory', String(limit));
  try {
    // 인증(읽기)은 통과하는지 먼저 확인
    const authCheck = await api('GET', '/cart', { token: user.token });
    console.log(`  제한 중 인증 API(GET /cart): ${authCheck.status}`);
    for (let k = 1; k <= 20; k++) {
      const title = `M4 큐실패 ${tag}-${k}`;
      const res = await api('POST', '/reform/request', { token: user.token, body: bodies.request(title) });
      sent.push({ title, status: res.status, ms: res.ms, error: res.ok ? undefined : (res.error ?? res.json?.error?.reason ?? JSON.stringify(res.json)) });
    }
  } finally {
    redisCli('CONFIG', 'SET', 'maxmemory', original);
  }

  const ok = (s: number) => s >= 200 && s < 300;
  const rows = await dbRowsWithTitles(sent.map((s) => s.title));
  const saved = new Set(rows.map((r) => r.title));
  const errorButSaved = sent.filter((s) => !ok(s.status) && saved.has(s.title)).length;
  const ids = rows.map((r) => r.reform_request_id);
  const reflectedNow = await esReflected(ids);
  console.log(`  응답 2xx ${sent.filter((s) => ok(s.status)).length}건 / DB 저장 ${rows.length}건 / 에러 응답인데 DB 저장 ${errorButSaved}건 / ES 반영 ${reflectedNow}건`);

  console.log(`  한도 복구, ${afterSec}초 대기 후 다시 확인`);
  await sleep(afterSec * 1000);
  const reflectedAfter = await esReflected(ids);
  console.log(`  ${afterSec}초 후 ES 반영 ${reflectedAfter}건 / 미반영 ${ids.length - reflectedAfter}건`);

  return {
    method: 'A: maxmemory로 쓰기만 거부',
    tag,
    redis: { usedMemory: used, limit, original },
    requests: sent.length,
    statusCounts: sent.reduce<Record<string, number>>((m, s) => ((m[s.status] = (m[s.status] ?? 0) + 1), m), {}),
    sampleError: sent.find((s) => !ok(s.status))?.error ?? null,
    savedInDb: rows.length,
    errorButSavedInDb: errorButSaved,
    esReflectedImmediately: reflectedNow,
    waitAfterRestoreSec: afterSec,
    esReflectedAfterWait: reflectedAfter,
    esNotReflectedAfterWait: ids.length - reflectedAfter
  };
}

async function methodB() {
  const tag = runTag();
  const { user } = await seedTokens();
  console.log('Redis 컨테이너 중지');
  docker('stop', CONTAINER);
  const titles: string[] = [];
  const authCalls: { status: number; ms: number; error?: string }[] = [];
  const publicCalls: { status: number; ms: number; error?: string }[] = [];
  try {
    for (let k = 1; k <= 5; k++) {
      const title = `M4B 레디스중지 ${tag}-${k}`;
      titles.push(title);
      const res = await api('POST', '/reform/request', { token: user.token, body: bodies.request(title), timeoutMs: 10_000 });
      authCalls.push({ status: res.status, ms: res.ms, error: res.error });
      const pub = await api('GET', `/search?type=ITEM&query=${encodeURIComponent('유니폼')}`, { timeoutMs: 10_000 });
      publicCalls.push({ status: pub.status, ms: pub.ms, error: pub.error });
    }
    const savedDuring = (await dbRowsWithTitles(titles)).length;
    console.log(`  인증 필요 API: ${authCalls.map((c) => c.status || c.error).join(', ')}`);
    console.log(`  인증 불필요 API(검색): ${publicCalls.map((c) => c.status || c.error).join(', ')}`);
    console.log(`  중지 중 DB 저장: ${savedDuring}건`);

    docker('start', CONTAINER);
    await waitFor(async () => redisCli('PING') === 'PONG', 60_000, 500);
    // 앱의 Redis 클라이언트가 다시 붙을 시간을 줍니다.
    const recoveredMs = await waitFor(async () => (await api('GET', '/cart', { token: user.token, timeoutMs: 3000 })).status === 200, 60_000, 1000);
    await sleep(5000);
    const savedAfter = (await dbRowsWithTitles(titles)).length;
    console.log(`  Redis 복구 후 인증 API 정상화 ${recoveredMs}ms, 늦게 저장된 요청 포함 DB 저장 ${savedAfter}건`);
    return {
      method: 'B: Redis 컨테이너 중지',
      tag,
      authRequiredApi: authCalls,
      publicApi: publicCalls,
      savedInDbDuringOutage: savedDuring,
      savedInDbAfterRecovery: savedAfter,
      authRecoveredAfterMs: recoveredMs
    };
  } finally {
    try {
      docker('start', CONTAINER);
    } catch {}
  }
}

async function main() {
  const { values } = parseArgs({ options: { method: { type: 'string', default: 'a' }, after: { type: 'string', default: '360' } } });
  await assertServerUp();
  if (values.method === 'a') saveResult('M4_A', await methodA(Number(values.after)));
  else if (values.method === 'b') saveResult('M4_B', await methodB());
  else throw new Error('--method는 a 또는 b입니다.');
  await closeAll();
}

main().catch(async (err) => {
  console.error(err);
  try {
    redisCli('CONFIG', 'SET', 'maxmemory', '0');
  } catch {}
  await closeAll();
  process.exit(1);
});

