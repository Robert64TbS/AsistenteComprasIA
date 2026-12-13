import { Inject, Injectable } from '@nestjs/common';
import type { HealthCheckStatus, HealthResponse } from '@asistente-compras/shared';
import type Redis from 'ioredis';
import type { Pool } from 'pg';
import { PG_POOL } from '../../infrastructure/database/database.constants';
import { REDIS_CLIENT } from '../../infrastructure/redis/redis.constants';

const CHECK_TIMEOUT_MS = 2_000;

interface CheckResult {
  status: HealthCheckStatus;
  latencyMs: number;
}

async function timed(check: () => Promise<unknown>): Promise<CheckResult> {
  const started = performance.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      check(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('timeout'));
        }, CHECK_TIMEOUT_MS);
      }),
    ]);
    return { status: 'up', latencyMs: Math.round(performance.now() - started) };
  } catch {
    return { status: 'down', latencyMs: Math.round(performance.now() - started) };
  } finally {
    clearTimeout(timer);
  }
}

@Injectable()
export class HealthService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  async check(): Promise<HealthResponse> {
    const [database, redis] = await Promise.all([
      timed(() => this.pool.query('SELECT 1')),
      timed(() => this.redis.ping()),
    ]);
    const healthy = database.status === 'up' && redis.status === 'up';
    return {
      status: healthy ? 'ok' : 'error',
      checks: { database, redis },
      timestamp: new Date().toISOString(),
    };
  }
}
