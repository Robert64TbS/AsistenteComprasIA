import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { Env } from '../../config/env.schema';
import { REDIS_CLIENT } from './redis.constants';

const logger = new Logger('Redis');

/** Cliente Redis compartido (rate limiting, caché y presupuestos de IA en fases siguientes). */
@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const redis = new Redis(config.get('REDIS_URL', { infer: true }), {
          // Falla rápido si Redis no responde en vez de encolar indefinidamente.
          maxRetriesPerRequest: 1,
          connectTimeout: 5_000,
        });
        // ioredis reintenta solo; aquí solo se registra el error (sin la URL, que puede llevar clave).
        redis.on('error', (error: Error) => {
          logger.warn(`Error de conexión con Redis: ${error.message}`);
        });
        return redis;
      },
    },
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async onApplicationShutdown(): Promise<void> {
    if (this.redis.status !== 'end') {
      await this.redis.quit().catch(() => {
        this.redis.disconnect();
      });
    }
  }
}
