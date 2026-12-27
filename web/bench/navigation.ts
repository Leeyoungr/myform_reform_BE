import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';

// 측정 조건
const URL_BASE = 'http://localhost:4173';
const QUERY = '유니폼';
const RUNS = 15;
const HOVER_MS = Number(process.argv[4] ?? 150); // 클릭 전 머무는 시간
const PASS_MS = Number(process.argv[3] ?? 60); // 글마다 지나가는 시간
const NETWORK = { latency: 150, down: 1_600, up: 750 }; // ms, kbps

const label = process.argv[2];
if (!label) throw new Error('사용법: npm run bench -- <이름> [지나가는 ms] [머무는 ms]');

const median = (v: number[]) =>
  [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
const p95 = (v: number[]) =>
  [...v].sort((a, b) => a - b)[Math.ceil(v.length * 0.95) - 1];
const stat = (v: number[]) => ({
  median: Math.round(median(v)),
  p95: Math.round(p95(v))
});

// 동작부터 화면 표시까지
async function startTimer(
  page: Page,
  event: 'click' | 'popstate',
  selectors: string[]
) {
  await page.evaluate(
    ([event, selectors]) => {
      const times: number[] = [];
      const w = window as unknown as { result: Promise<number[]> };
      w.result = new Promise((resolve) => {
        const start = () => {
          const t0 = performance.now();
          const check = () => {
            selectors.forEach((selector, i) => {
              if (times[i] === undefined && document.querySelector(selector)) {
                times[i] = performance.now() - t0;
              }
            });
            const done = selectors.every((_, i) => times[i] !== undefined);
            if (done) resolve(times);
            else requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        };
        window.addEventListener(event, start, { once: true, capture: true });
      });
    },
    [event, selectors] as const
  );
}
const readTimer = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { result: Promise<number[]> }).result
  );

const browser = await chromium.launch({ channel: 'chrome' });

async function run(target: number) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 }
  });
  const page = await context.newPage();
  // 가짜 사진 주소 제외
  await page.route('https://example.com/**', (route) => route.abort());

  const api = { search: 0, detail: 0 };
  page.on('request', (req) => {
    if (req.url().includes('/api/v1/search')) api.search++;
    if (req.url().includes('/api/v1/reform/request/')) api.detail++;
  });

  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: NETWORK.latency,
    downloadThroughput: (NETWORK.down * 1000) / 8,
    uploadThroughput: (NETWORK.up * 1000) / 8
  });

  const links = page.locator('.result-title a');
  await page.goto(`${URL_BASE}/search?q=${encodeURIComponent(QUERY)}`);
  await links.first().waitFor();

  // 30건까지 더 보기
  await page.getByRole('button', { name: '더 보기' }).click();
  await links.nth(29).waitFor();
  const before = await links.count();

  // 글 3개를 지나 클릭
  await links.nth(target).scrollIntoViewIfNeeded();
  const boxes = [];
  for (const i of [3, 2, 1, 0]) {
    boxes.push((await links.nth(target - i).boundingBox())!);
  }
  for (const [i, box] of boxes.entries()) {
    await page.mouse.move(box.x + 10, box.y + box.height / 2);
    await page.waitForTimeout(i < 3 ? PASS_MS : HOVER_MS);
  }
  await startTimer(page, 'click', ['.detail h1', '.detail-content']);
  await page.mouse.down();
  await page.mouse.up();
  const [title, detail] = await readTimer(page);

  // 뒤로 가기
  await startTimer(page, 'popstate', ['.result-title a']);
  await page.goBack();
  const [back] = await readTimer(page);
  await page.waitForTimeout(500);
  const after = await links.count();

  await context.close();
  return { title, detail, back, before, after, api };
}

await run(6); // 예열
const runs = [];
for (let i = 0; i < RUNS; i++) runs.push(await run(4 + (i % 10)));
const version = browser.version();
await browser.close();

const result = {
  label,
  measuredAt: new Date().toISOString(),
  commit: execSync('git rev-parse --short HEAD').toString().trim(),
  conditions: {
    chrome: version,
    runs: RUNS,
    hoverMs: HOVER_MS,
    passMs: PASS_MS,
    network: NETWORK
  },
  titleMs: stat(runs.map((r) => r.title)),
  detailMs: stat(runs.map((r) => r.detail)),
  backMs: stat(runs.map((r) => r.back)),
  listCount: { before: runs[0].before, after: runs[0].after },
  apiPerRun: {
    search: median(runs.map((r) => r.api.search)),
    detail: median(runs.map((r) => r.api.detail))
  },
  raw: runs
};
writeFileSync(
  new URL(`./results/${label}.json`, import.meta.url),
  JSON.stringify(result, null, 2) + '\n'
);
const { raw: _raw, ...summary } = result;
console.log(JSON.stringify(summary, null, 2));
