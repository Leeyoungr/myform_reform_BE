import { prisma } from '../../config/prisma.config.js';
import { redisClient } from '../../config/redis.js';
import { esClient } from '../../config/elasticsearch.js';
import { searchSyncQueue } from '../../worker/search.queue.js';
import { withTimeout } from '../../utils/withTimeout.js';

const CHECK_TIMEOUT_MS = 2000;

export interface HealthCheckResult {
  status: 'healthy' | 'unhealthy';
  timestamp: string;
  services: {
    server: ServiceStatus;
    prisma: ServiceStatus;
    redis: ServiceStatus;
    elasticsearch: ServiceStatus;
    bullmq: ServiceStatus;
  };
}

export interface ServiceStatus {
  status: 'up' | 'down';
  latency?: number;
  error?: string;
}

export class CheckService {
  constructor() {}

  async helloworld(): Promise<string> {
    return 'hello world';
  }

  async healthCheck(): Promise<HealthCheckResult> {
    const [dbStatus, redisStatus, esStatus, bullmqStatus] = await Promise.all([
      this.check('DB', () => prisma.$queryRaw`SELECT 1`),
      this.check('Redis', () => redisClient.ping()),
      this.check('검색 서버', () => esClient.ping()),
      this.check('작업 큐', () => searchSyncQueue.getJobCounts())
    ]);

    const allHealthy =
      dbStatus.status === 'up' &&
      redisStatus.status === 'up' &&
      esStatus.status === 'up' &&
      bullmqStatus.status === 'up';

    return {
      status: allHealthy ? 'healthy' : 'unhealthy',
      timestamp: new Date().toISOString(),
      services: {
        server: { status: 'up' },
        prisma: dbStatus,
        redis: redisStatus,
        elasticsearch: esStatus,
        bullmq: bullmqStatus
      }
    };
  }

  // 오류 원문은 로그에만
  private async check(
    name: string,
    run: () => Promise<unknown>
  ): Promise<ServiceStatus> {
    const startTime = Date.now();
    try {
      await withTimeout(run, CHECK_TIMEOUT_MS);
      return { status: 'up', latency: Date.now() - startTime };
    } catch (error) {
      console.error(`[Health] ${name} 확인 실패:`, error);
      return {
        status: 'down',
        latency: Date.now() - startTime,
        error: `${name} 연결 실패`
      };
    }
  }
}
