import dotenv from 'dotenv';

dotenv.config();

// Redis 연결 옵션 (BullMQ 공유)
export const redisOptions = {
  host: process.env.REDIS_HOST || 'localhost',
  port: Number(process.env.REDIS_PORT) || 6379,
  password: process.env.REDIS_PASSWORD,
  maxRetriesPerRequest: null
};
