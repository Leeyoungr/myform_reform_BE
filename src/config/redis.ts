import { createClient } from 'redis';
import { redisClientOptions } from './redis.options.js';

// Redis 클라이언트 인스턴스 생성
const redisClient = createClient(redisClientOptions);

// 연결 에러 및 성공 로깅
redisClient.on('error', (err) =>
  console.error('🔴 [Infrastructure] Redis Connection Error:', err, err)
);
redisClient.on('connect', () =>
  console.log('🟢 [Infrastructure] Redis Connection Success')
);

// 실제 연결 시도
await redisClient.connect();

export const REDIS_KEYS = {
  AUTH_CODE : (phone:string) => `auth:${phone}`,
  VERIFIED: (phone:string) => `verified:${phone}`,
  BLOCK: (phone:string) => `block:${phone}`,
  REFRESH_TOKEN: (userId:string) => `refreshToken:${userId}`,
  BLACKLIST: (accessToken: string | undefined) => `blacklist:${accessToken}`
};

export { redisClient };
