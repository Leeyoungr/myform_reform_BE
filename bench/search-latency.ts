/**
 * M6 검색 응답 시간 (+ M9 ES 메모리)
 *
 *   npm run bench:latency               # 워밍업 30초 + 측정 60초, 가상 사용자 20명, 3회 → 중앙값
 *   npm run bench:latency -- --runs 3 --vus 20
 *
 * k6(bench/k6/search-load.js)가 평가셋 검색어를 무작위로 검색합니다. 생각 시간 없이 계속 보내는 닫힌 부하라
 * 응답 시간과 함께 처리량(초당 요청 수)도 기록합니다.
 * 실행하는 동안 10초마다 ES의 _nodes/stats/jvm,breaker를 모아 힙 최대 사용률, GC 횟수·시간,
 * 서킷 브레이커 작동 횟수를 M9로 저장합니다.
 */
import { spawn } from 'child_process';
import { readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { parseArgs } from 'util';
import { API, assertServerUp, closeAll, es, median, round, saveResult, sleep } from './lib.js';

interface JvmSample {
  heapUsedPercent: number;
  heapMaxBytes: number;
  gc: Record<string, { count: number; timeMs: number }>;
  breakersTripped: number;
}

async function jvmSample(): Promise<JvmSample | null> {
  try {
    const res: any = await es.nodes.stats({ metric: ['jvm', 'breaker'] });
    const node: any = Object.values(res.nodes)[0];
    const gc: JvmSample['gc'] = {};
    for (const [name, c] of Object.entries<any>(node.jvm.gc.collectors)) {
      gc[name] = { count: c.collection_count, timeMs: c.collection_time_in_millis };
    }
    const breakersTripped = Object.values<any>(node.breakers).reduce((n, b) => n + (b.tripped ?? 0), 0);
    return { heapUsedPercent: node.jvm.mem.heap_used_percent, heapMaxBytes: node.jvm.mem.heap_max_in_bytes, gc, breakersTripped };
  } catch {
    return null;
  }
}

function runK6(vus: number, out: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn('k6', ['run', '--quiet', 'bench/k6/search-load.js'], {
      env: { ...process.env, API, VUS: String(vus), SUMMARY_OUT: out },
      stdio: ['ignore', 'inherit', 'inherit']
    });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

async function main() {
  const { values } = parseArgs({ options: { runs: { type: 'string', default: '3' }, vus: { type: 'string', default: '20' } } });
  const runs = Number(values.runs);
  const vus = Number(values.vus);
  await assertServerUp();

  const results = [];
  const jvmRuns = [];
  for (let i = 1; i <= runs; i++) {
    console.log(`\n[M6] ${i}/${runs}회 (워밍업 30초 + 측정 60초, VU ${vus})`);
    const out = join(tmpdir(), `myform-k6-search-${process.pid}-${i}.json`);

    // k6가 도는 동안 10초마다 JVM 상태 수집
    const samples: JvmSample[] = [];
    let running = true;
    const sampler = (async () => {
      while (running) {
        const s = await jvmSample();
        if (s) samples.push(s);
        await sleep(10_000);
      }
    })();
    const code = await runK6(vus, out);
    running = false;
    await sampler;
    const last = await jvmSample();
    if (last) samples.push(last);
    if (code !== 0) throw new Error(`k6가 ${code}로 종료했습니다.`);

    const summary = JSON.parse(readFileSync(out, 'utf8'));
    rmSync(out, { force: true });
    const d = summary.metrics['http_req_duration{phase:measure}'].values;
    const f = summary.metrics['http_req_failed{phase:measure}'].values;
    const r = summary.metrics['http_reqs{phase:measure}'].values;
    const run = {
      run: i,
      requests: r.count,
      rps: round(r.rate, 1),
      p50: round(d.med, 1),
      p95: round(d['p(95)'], 1),
      p99: round(d['p(99)'], 1),
      max: round(d.max, 1),
      errorRate: round(f.rate, 4)
    };
    results.push(run);
    console.log(`  p50 ${run.p50}ms  p95 ${run.p95}ms  에러율 ${run.errorRate}  ${run.rps} req/s`);

    if (samples.length >= 2) {
      const first = samples[0];
      const end = samples[samples.length - 1];
      jvmRuns.push({
        run: i,
        samples: samples.length,
        heapMaxBytes: end.heapMaxBytes,
        heapUsedPercentMax: Math.max(...samples.map((s) => s.heapUsedPercent)),
        gc: Object.fromEntries(
          Object.keys(end.gc).map((k) => [k, { count: end.gc[k].count - first.gc[k].count, timeMs: end.gc[k].timeMs - first.gc[k].timeMs }])
        ),
        breakersTripped: end.breakersTripped - first.breakersTripped
      });
    }
  }

  const m6 = {
    config: { runs, vus, warmupSec: 30, measureSec: 60, thinkTime: 0 },
    median: {
      p50: median(results.map((r) => r.p50)),
      p95: median(results.map((r) => r.p95)),
      errorRate: median(results.map((r) => r.errorRate)),
      rps: median(results.map((r) => r.rps))
    },
    runs: results
  };
  console.log(`\nM6 중앙값: p50 ${m6.median.p50}ms  p95 ${m6.median.p95}ms  에러율 ${m6.median.errorRate}  ${m6.median.rps} req/s`);
  saveResult('M6', m6);

  if (jvmRuns.length) {
    const m9 = {
      sampleIntervalSec: 10,
      heapMaxBytes: jvmRuns[0].heapMaxBytes,
      heapUsedPercentMax: Math.max(...jvmRuns.map((j) => j.heapUsedPercentMax)),
      breakersTripped: jvmRuns.reduce((n, j) => n + j.breakersTripped, 0),
      runs: jvmRuns
    };
    console.log(`M9 힙 최대 사용률 ${m9.heapUsedPercentMax}% (힙 ${round(m9.heapMaxBytes / 1024 / 1024, 0)}MB), 브레이커 작동 ${m9.breakersTripped}회`);
    saveResult('M9', m9);
  }
  await closeAll();
}

main().catch(async (err) => {
  console.error(err);
  await closeAll();
  process.exit(1);
});
