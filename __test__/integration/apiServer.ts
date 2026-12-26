import { spawn } from 'child_process';
import fs from 'fs';
import jwt from 'jsonwebtoken';

const PORT = 3105;
const BASE = `http://localhost:${PORT}/myform_reform/api/v1`;
const LEAK =
  /prisma|invocation|node_modules|\/Users\/|\/app\/|\.[jt]s:\d|SELECT |INSERT |UPDATE |DELETE FROM/i;

let seq = 0;
let log = ''; // 실패 원인 확인용

// 매번 다른 토큰
export const signToken = (payload: object) =>
  jwt.sign({ ...payload, seq: ++seq }, process.env.JWT_SECRET!, {
    expiresIn: '1h'
  });

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 실제 서버 프로세스 실행
export async function startServer(env: Record<string, string> = {}) {
  // git에 없는 생성 파일
  if (!fs.existsSync('src/routes/tsoaRoutes.ts'))
    throw new Error('라우트 파일이 없음: npm run build 먼저 실행');

  const server = spawn(process.execPath, ['--import', 'tsx', 'src/app.ts'], {
    env: { ...process.env, PORT: String(PORT), ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  log = '';
  const keep = (chunk: Buffer) => (log = (log + chunk).slice(-3000));
  server.stdout.on('data', keep);
  server.stderr.on('data', keep);

  const stop = async () => {
    if (server.exitCode !== null) return;
    const closed = new Promise((r) => server.once('exit', r));
    server.kill('SIGKILL');
    await closed;
  };

  const end = Date.now() + 30_000;
  while (Date.now() < end && server.exitCode === null) {
    const ready = await fetch(`${BASE}/`).then(
      (r) => r.ok,
      () => false
    );
    if (ready) return stop;
    await sleep(200);
  }
  await stop();
  throw new Error(`서버가 켜지지 않음\n${log}`);
}

export async function api(
  method: string,
  path: string,
  token?: string,
  body?: unknown,
  headers: Record<string, string> = {}
) {
  const started = Date.now();
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...headers,
      ...(token && { authorization: `Bearer ${token}` }),
      ...(body !== undefined && { 'content-type': 'application/json' })
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000)
  });
  const text = await res.text();
  // 모든 오류 응답 공통 확인
  if (!res.ok) expect(text).not.toMatch(LEAK);
  if (res.status === 500) console.error(`500: ${method} ${path}\n${log}`);
  return {
    status: res.status,
    cookie: res.headers.get('set-cookie') ?? '',
    json: JSON.parse(text),
    ms: Date.now() - started
  };
}
