import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Env } from '../../config/env.schema';
import { PrismaClient } from './generated/client';

const logger = new Logger('Prisma');

/**
 * Cliente de Prisma compartido (ARCHITECTURE.md §1 regla 4: cada módulo escribe solo en sus
 * tablas). Prisma 7 se conecta a través del adaptador `pg`; la conexión se abre en la primera
 * consulta, así que la API arranca aunque PostgreSQL tarde y `/health` lo informa.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(config: ConfigService<Env, true>) {
    const adapter = new PrismaPg(
      {
        connectionString: config.get('DATABASE_URL', { infer: true }),
        max: config.get('DATABASE_POOL_MAX', { infer: true }),
        connectionTimeoutMillis: 5_000,
        idleTimeoutMillis: 30_000,
      },
      {
        // Sin este callback, un error en una conexión ociosa tumbaría el proceso.
        onPoolError: (error) => {
          logger.warn(`Error en conexión ociosa de PostgreSQL: ${error.message}`);
        },
      },
    );
    super({ adapter });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
