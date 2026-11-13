/**
 * M2 색인 반영 범위 + M5 색인 반영 지연
 *
 *   npm run bench:sync                # M2 → M5(요청서 100건)
 *   npm run bench:sync -- --only m2
 *   npm run bench:sync -- --only m5 --count 100
 *
 * M2: 쓰기 7가지를 API로 실행하고, 최대 10초 동안 ES 문서(타입_ID)를 확인합니다.
 *     등록·수정은 최신 제목이 보이면 반영, 삭제는 문서가 없으면 반영입니다.
 *     수정·삭제는 앞에서 이 스크립트가 등록한 글을 대상으로 합니다 (시드 데이터는 건드리지 않음).
 * M5: 정상 상태에서 요청서를 N건 등록하며, API 응답 후 ES에 보일 때까지의 시간을 20ms 간격으로 폴링합니다.
 *     BullMQ 작업의 등록(timestamp)→완료(finishedOn) 시간도 함께 냅니다.
 */
import { parseArgs } from 'util';
import { Queue } from 'bullmq';
import {
  api,
  ApiResult,
  assertServerUp,
  bodies,
  closeAll,
  DocType,
  esDocs,
  esId,
  now,
  percentile,
  prisma,
  round,
  runTag,
  saveResult,
  seedTokens,
  waitFor
} from './lib.js';

const WAIT_MS = 10_000;

interface ScenarioResult {
  scenario: string;
  endpoint: string;
  api: { status: number; ms: number; error?: string };
  reflected: boolean;
  waitedMs: number | null;
  note?: string;
}

function apiSummary(res: ApiResult) {
  return { status: res.status, ms: res.ms, ...(res.ok ? {} : { error: res.error ?? JSON.stringify(res.json?.error ?? res.json) }) };
}

/** ES에 제목이 expected인 문서가 보일 때까지 */
async function waitTitle(type: DocType, id: string, expected: string) {
  return waitFor(async () => (await esDocs([esId(type, id)])).get(esId(type, id))?.title === expected, WAIT_MS);
}

async function waitGone(type: DocType, id: string) {
  return waitFor(async () => (await esDocs([esId(type, id)])).get(esId(type, id))?.found === false, WAIT_MS);
}

async function m2() {
  const tag = runTag();
  const { user, reformer } = await seedTokens();
  const results: ScenarioResult[] = [];
  const push = (r: ScenarioResult) => {
    results.push(r);
    console.log(`  ${r.reflected ? '✅' : '❌'} ${r.scenario.padEnd(10)} API ${r.api.status}  ${r.waitedMs !== null ? `${r.waitedMs}ms 후 반영` : '10초 안에 반영 안 됨'}${r.note ? `  (${r.note})` : ''}`);
  };

  // 1·2. 상품 등록 → 수정
  const itemTitle = `M2 상품 등록 ${tag}`;
  let res = await api('POST', '/profile/add/item', { token: reformer.token, body: bodies.item(itemTitle) });
  const item = await prisma.item.findFirst({ where: { title: itemTitle }, select: { item_id: true } });
  push({
    scenario: '상품 등록',
    endpoint: 'POST /profile/add/item',
    api: apiSummary(res),
    ...(item ? await reflectedTitle('ITEM', item.item_id, itemTitle) : { reflected: false, waitedMs: null, note: 'DB에 저장되지 않음' })
  });
  if (item) {
    const updated = `M2 상품 수정 ${tag}`;
    res = await api('PATCH', `/profile/item/${item.item_id}`, { token: reformer.token, body: { title: updated } });
    push({ scenario: '상품 수정', endpoint: 'PATCH /profile/item/{id}', api: apiSummary(res), ...(await reflectedTitle('ITEM', item.item_id, updated)) });
  }

  // 3·4. 제안서 등록 → 수정
  const proposalTitle = `M2 제안서 등록 ${tag}`;
  res = await api('POST', '/profile/add/reform', { token: reformer.token, body: bodies.proposal(proposalTitle) });
  const proposal = await prisma.reform_proposal.findFirst({ where: { title: proposalTitle }, select: { reform_proposal_id: true } });
  push({
    scenario: '제안서 등록',
    endpoint: 'POST /profile/add/reform',
    api: apiSummary(res),
    ...(proposal ? await reflectedTitle('PROPOSAL', proposal.reform_proposal_id, proposalTitle) : { reflected: false, waitedMs: null, note: 'DB에 저장되지 않음' })
  });
  if (proposal) {
    const updated = `M2 제안서 수정 ${tag}`;
    res = await api('PATCH', `/reform/proposal/${proposal.reform_proposal_id}`, { token: reformer.token, body: { title: updated } });
    push({ scenario: '제안서 수정', endpoint: 'PATCH /reform/proposal/{id}', api: apiSummary(res), ...(await reflectedTitle('PROPOSAL', proposal.reform_proposal_id, updated)) });
  }

  // 5·6·7. 요청서 등록 → 수정 → 삭제
  const requestTitle = `M2 요청서 등록 ${tag}`;
  res = await api('POST', '/reform/request', { token: user.token, body: bodies.request(requestTitle) });
  const request = await prisma.reform_request.findFirst({ where: { title: requestTitle }, select: { reform_request_id: true } });
  push({
    scenario: '요청서 등록',
    endpoint: 'POST /reform/request',
    api: apiSummary(res),
    ...(request ? await reflectedTitle('REQUEST', request.reform_request_id, requestTitle) : { reflected: false, waitedMs: null, note: 'DB에 저장되지 않음' })
  });
  if (request) {
    const id = request.reform_request_id;
    const updated = `M2 요청서 수정 ${tag}`;
    res = await api('PATCH', `/reform/request/${id}`, { token: user.token, body: { title: updated } });
    push({ scenario: '요청서 수정', endpoint: 'PATCH /reform/request/{id}', api: apiSummary(res), ...(await reflectedTitle('REQUEST', id, updated)) });

    // 삭제는 ES에 문서가 있을 때만 의미가 있으므로 전제 조건을 기록합니다.
    const before = (await esDocs([esId('REQUEST', id)])).get(esId('REQUEST', id))?.found ?? false;
    res = await api('DELETE', `/reform/request/${id}`, { token: user.token });
    const waited = await waitGone('REQUEST', id);
    push({
      scenario: '요청서 삭제',
      endpoint: 'DELETE /reform/request/{id}',
      api: apiSummary(res),
      reflected: waited !== null,
      waitedMs: waited,
      note: before ? undefined : '삭제 전에도 ES에 문서가 없었음'
    });
  }

  const reflected = results.filter((r) => r.reflected).length;
  console.log(`\nM2 반영된 쓰기 시나리오: ${reflected} / 7`);
  return { reflected, total: 7, waitMs: WAIT_MS, tag, scenarios: results };
}

async function reflectedTitle(type: DocType, id: string, title: string) {
  const waited = await waitTitle(type, id, title);
  return { reflected: waited !== null, waitedMs: waited };
}

async function m5(count: number) {
  const tag = runTag();
  const { user } = await seedTokens();
  const POLL_MS = 20;
  const samples: { id: string; apiMs: number; afterResponseMs: number | null; fromRequestMs: number | null }[] = [];

  for (let i = 0; i < count; i++) {
    const title = `M5 지연 ${tag}-${i + 1}`;
    const t0 = now();
    const res = await api('POST', '/reform/request', { token: user.token, body: bodies.request(title) });
    const t1 = now();
    const id: string | undefined = res.ok ? res.json?.success : undefined;
    if (!id) {
      samples.push({ id: '', apiMs: res.ms, afterResponseMs: null, fromRequestMs: null });
      continue;
    }
    const waited = await waitFor(
      async () => (await esDocs([esId('REQUEST', id)])).get(esId('REQUEST', id))?.found === true,
      WAIT_MS,
      POLL_MS
    );
    samples.push({
      id,
      apiMs: res.ms,
      afterResponseMs: waited,
      fromRequestMs: waited === null ? null : round(t1 - t0 + waited, 1)
    });
    if ((i + 1) % 20 === 0) console.log(`  ${i + 1}/${count}`);
  }

  // BullMQ 작업 시각: 등록(timestamp) → 처리 시작(processedOn) → 완료(finishedOn)
  const queue = new Queue('search-sync-queue', {
    connection: {
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT ?? 6379),
      password: process.env.REDIS_PASSWORD
    }
  });
  const ids = new Set(samples.map((s) => s.id).filter(Boolean));
  // ES에 보인 직후에는 마지막 작업이 아직 completed로 옮겨지기 전일 수 있어 잠깐 기다립니다.
  const completedJobs = async () => (await queue.getJobs(['completed'], 0, -1)).filter((j) => ids.has(j.data?.id));
  await waitFor(async () => (await completedJobs()).length >= ids.size, 5000, 200);
  const jobs = await completedJobs();
  await queue.close();
  const jobTotal = jobs.map((j) => (j.finishedOn ?? 0) - j.timestamp).filter((v) => v >= 0);
  const jobWait = jobs.map((j) => (j.processedOn ?? 0) - j.timestamp).filter((v) => v >= 0);

  const stat = (values: number[]) => ({ p50: percentile(values, 50), p95: percentile(values, 95), max: values.length ? Math.max(...values) : null });
  const visible = samples.filter((s) => s.afterResponseMs !== null);
  const out = {
    count,
    pollIntervalMs: POLL_MS,
    reflected: visible.length,
    api: stat(samples.map((s) => s.apiMs)),
    afterResponse: stat(visible.map((s) => s.afterResponseMs!)),
    fromRequest: stat(visible.map((s) => s.fromRequestMs!)),
    job: { count: jobs.length, enqueueToFinish: stat(jobTotal), enqueueToStart: stat(jobWait) }
  };
  console.log(`\nM5 요청서 ${count}건: 반영 ${out.reflected}건`);
  console.log(`  API 응답 후 → 검색 반영  p50 ${out.afterResponse.p50}ms  p95 ${out.afterResponse.p95}ms (폴링 ${POLL_MS}ms 간격)`);
  console.log(`  요청 시작 → 검색 반영    p50 ${out.fromRequest.p50}ms  p95 ${out.fromRequest.p95}ms`);
  console.log(`  BullMQ 등록 → 완료       p50 ${out.job.enqueueToFinish.p50}ms  p95 ${out.job.enqueueToFinish.p95}ms (작업 ${jobs.length}건)`);
  return out;
}

async function main() {
  const { values } = parseArgs({ options: { only: { type: 'string' }, count: { type: 'string', default: '100' } } });
  await assertServerUp();
  if (!values.only || values.only === 'm2') {
    console.log('[M2 색인 반영 범위]');
    saveResult('M2', await m2());
  }
  if (!values.only || values.only === 'm5') {
    console.log('\n[M5 색인 반영 지연]');
    saveResult('M5', await m5(Number(values.count)));
  }
  await closeAll();
}

main().catch(async (err) => {
  console.error(err);
  await closeAll();
  process.exit(1);
});
