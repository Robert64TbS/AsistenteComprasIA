import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import type { Env } from '../../config/env.schema';
import { PG_POOL } from './database.constants';

const logger = new Logger('Database');

/**
 * Conexión mínima a PostgreSQL, usada solo por `/health` en la Fase 1.
 * En la Fase 2 se reemplaza por `PrismaService` (ver ROADMAP.md).
 */
@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const pool = new Pool({
          connectionString: config.get('DATABASE_URL', { infer: true }),
          max: 2,
          connectionTimeoutMillis: 3_000,
          idleTimeoutMillis: 30_000,
        });
        // Sin este listener, un error en una conexión ociosa tumbaría el proceso.
        pool.on('error', (error) => {
          logger.warn(`Error en conexión ociosa de PostgreSQL: ${error.message}`);
        });
        return pool;
      },
    },
  ],
  exports: [PG_POOL],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
