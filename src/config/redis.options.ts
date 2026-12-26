import dotenv from 'dotenv';

dotenv.config();

// Redis 연결 옵션 (BullMQ 공유)
export const redisOptions = {
  host: process.env.REDIS_HOST || 'localhost',
  port: Number(process.env.REDIS_PORT) || 6379,
  password: process.env.REDIS_PASSWORD,
  maxRetriesPerRequest: null
};

// 로그인·인증용 연결 (끊기면 대기 없이 실패)
export const redisClientOptions = {
  url: `redis://${redisOptions.host}:${redisOptions.port}`,
  password: redisOptions.password,
  disableOfflineQueue: true
};
