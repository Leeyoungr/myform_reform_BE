/**
 * 측정 환경 기록 (기록표의 '측정 환경' 칸)
 *
 *   npx tsx bench/env-info.ts
 *
 * CPU·메모리·OS, Docker 자원 한도, ES·PostgreSQL·Redis·Node 버전, ES 힙, 데이터 건수, 평가셋 검색어 수,
 * 그리고 측정 조건(load average, 여유 메모리, docker ps, 측정과 무관한 실행 중 컨테이너)을 저장합니다.
 * 측정을 시작하기 직전에 실행해야 조건이 맞습니다.
 */
import { execFileSync } from 'child_process';
import os from 'os';
import { closeAll, docker, es, prisma, saveResult } from './lib.js';
import { loadQueries } from './m1-common.js';

function sh(cmd: string, args: string[]): string | null {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

async function main() {
  const esInfo: any = await es.info();
  const nodes: any = await es.nodes.stats({ metric: ['jvm'] });
  const node: any = Object.values(nodes.nodes)[0];
  const [pg] = await prisma.$queryRaw<{ version: string }[]>`SELECT version()`;
  const redisVersion = /redis_version:(\S+)/.exec(
    sh('docker', ['exec', 'myform-redis', 'redis-cli', '-a', process.env.REDIS_PASSWORD ?? '', '--no-auth-warning', 'INFO', 'server']) ?? ''
  )?.[1];
  const [items, proposals, requests, reformers, users] = await Promise.all([
    prisma.item.count(),
    prisma.reform_proposal.count(),
    prisma.reform_request.count(),
    prisma.owner.count(),
    prisma.user.count()
  ]);
  const limits = Object.fromEntries(
    ['myform-es', 'myform-postgres', 'myform-redis'].map((c) => {
      const [mem, cpus] = docker('inspect', '-f', '{{.HostConfig.Memory}} {{.HostConfig.NanoCpus}}', c).split(' ').map(Number);
      return [c, { memoryBytes: mem || null, cpus: cpus ? cpus / 1e9 : null }];
    })
  );
  const running = docker('ps', '--format', '{{.Names}}').split('\n').filter(Boolean);
  const others = running.filter((n) => !n.startsWith('myform-'));
  const dockerPs = docker('ps', '--format', 'table {{.Names}}\t{{.Image}}\t{{.Status}}').split('\n');
  const pageSize = Number(sh('pagesize', []) ?? 16384);
  const vm = sh('vm_stat', []) ?? '';
  const pages = (name: string) => Number(new RegExp(`${name}:\\s+(\\d+)`).exec(vm)?.[1] ?? 0);
  const freeMemoryMB = Math.round(((pages('Pages free') + pages('Pages inactive') + pages('Pages speculative')) * pageSize) / 1024 / 1024);

  const env = {
    machine: {
      cpu: os.cpus()[0]?.model,
      cores: os.cpus().length,
      memoryGB: Math.round(os.totalmem() / 1024 ** 3),
      os: `${sh('sw_vers', ['-productName']) ?? os.type()} ${sh('sw_vers', ['-productVersion']) ?? os.release()} (${os.arch()})`
    },
    docker: {
      version: sh('docker', ['version', '--format', '{{.Server.Version}}']),
      cpus: Number(docker('info', '--format', '{{.NCPU}}')),
      memoryGB: Math.round(Number(docker('info', '--format', '{{.MemTotal}}')) / 1024 ** 3 * 10) / 10,
      containerLimits: limits,
      otherRunningContainers: others.length
    },
    versions: {
      elasticsearch: esInfo.version.number,
      postgres: pg.version.split(' ').slice(0, 2).join(' '),
      redis: redisVersion ?? null,
      node: process.version
    },
    conditions: {
      loadAverage: os.loadavg().map((v) => Math.round(v * 100) / 100),
      freeMemoryMB,
      otherContainers: others,
      dockerPs
    },
    esHeapMaxMB: Math.round(node.jvm.mem.heap_max_in_bytes / 1024 / 1024),
    data: { items, proposals, requests, reformers, users },
    evalQueries: loadQueries().queries.length
  };
  console.log(JSON.stringify(env, null, 2));
  if (others.length) {
    console.log(`\n⚠️  측정과 무관한 컨테이너 ${others.length}개가 실행 중입니다. 응답 시간(M5·M6)에 영향을 줄 수 있습니다.`);
  }
  saveResult('env', env);
  await closeAll();
}

main().catch(async (err) => {
  console.error(err);
  await closeAll();
  process.exit(1);
});
