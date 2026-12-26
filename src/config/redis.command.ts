import { RedisStorageError } from '../routes/auth/auth.error.js';
import { withTimeout } from '../utils/withTimeout.js';
import { redisClient } from './redis.js';

const TIMEOUT_MS = 1000;
const WRITE_LIFETIME_MS = 700; // 응답 제한 시간보다 짧게

// 마감이 지난 명령은 버림 (Redis 시계 기준)
const WRITE_SCRIPT = `
local now = redis.call('TIME')
if now[1] * 1000 + now[2] / 1000 > tonumber(ARGV[1]) then return 0 end
for _, command in ipairs(cjson.decode(ARGV[2])) do
  redis.call(unpack(command))
end
return 1`;

// 실패와 무응답은 503
async function orUnavailable<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    console.error('[Redis] 인증 정보 처리 실패:', err);
    throw new RedisStorageError('잠시 후 다시 시도해주세요.');
  }
}

export const readRedis = (key: string) =>
  orUnavailable(() => withTimeout(() => redisClient.get(key), TIMEOUT_MS));

// 여러 명령을 한 번에 실행 (늦게 실행되지 않음)
export const writeRedis = (...commands: string[][]) =>
  orUnavailable(async () => {
    const [seconds, micros] = await withTimeout(
      () => redisClient.time(),
      TIMEOUT_MS
    );
    const deadline =
      Number(seconds) * 1000 + Number(micros) / 1000 + WRITE_LIFETIME_MS;
    const done = await withTimeout(
      () =>
        redisClient.eval(WRITE_SCRIPT, {
          arguments: [String(deadline), JSON.stringify(commands)]
        }),
      TIMEOUT_MS
    );
    if (done !== 1) throw new Error('마감 시각 초과');
  });
