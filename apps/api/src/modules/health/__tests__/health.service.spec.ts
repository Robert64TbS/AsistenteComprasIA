import { HealthResponseSchema } from '@asistente-compras/shared';
import type Redis from 'ioredis';
import type { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { HealthService } from '../health.service';

function createService(db: () => Promise<unknown>, redis: () => Promise<unknown>) {
  const prisma = { $queryRaw: jest.fn(db) } as unknown as PrismaService;
  const client = { ping: jest.fn(redis) } as unknown as Redis;
  return new HealthService(prisma, client);
}

describe('HealthService', () => {
  it('devuelve ok cuando PostgreSQL y Redis responden', async () => {
    const result = await createService(
      () => Promise.resolve({ rows: [] }),
      () => Promise.resolve('PONG'),
    ).check();
    expect(HealthResponseSchema.parse(result).status).toBe('ok');
    expect(result.checks.database.status).toBe('up');
    expect(result.checks.redis.status).toBe('up');
  });

  it('devuelve error si la base de datos falla', async () => {
    const result = await createService(
      () => Promise.reject(new Error('ECONNREFUSED')),
      () => Promise.resolve('PONG'),
    ).check();
    expect(result.status).toBe('error');
    expect(result.checks.database.status).toBe('down');
    expect(result.checks.redis.status).toBe('up');
  });

  it('marca como caído un servicio que no responde a tiempo', async () => {
    jest.useFakeTimers();
    try {
      const pending = createService(
        () => Promise.resolve({ rows: [] }),
        () => new Promise(() => undefined),
      ).check();
      await jest.advanceTimersByTimeAsync(2_500);
      const result = await pending;
      expect(result.status).toBe('error');
      expect(result.checks.redis.status).toBe('down');
    } finally {
      jest.useRealTimers();
    }
  });
});
