import type { INestApplication, ModuleMetadata } from '@nestjs/common';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import type Redis from 'ioredis';
import type { App } from 'supertest/types';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { REDIS_CLIENT } from '../../src/infrastructure/redis/redis.constants';
import { setupApp } from '../../src/setup-app';

/** Levanta la API completa con la misma configuración HTTP que producción. */
export async function createTestApp(
  options: {
    controllers?: ModuleMetadata['controllers'];
    override?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
  } = {},
): Promise<INestApplication<App>> {
  let builder = Test.createTestingModule({
    imports: [AppModule],
    controllers: options.controllers ?? [],
  });
  if (options.override) builder = options.override(builder);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>();
  setupApp(app);
  await app.init();
  await resetRedis(app);
  return app;
}

/** Base de Redis exclusiva de tests: contadores del rate limit, caché y presupuestos a cero. */
export async function resetRedis(app: INestApplication): Promise<void> {
  await app.get<Redis>(REDIS_CLIENT).flushdb();
}

/** Borra los datos que crean los tests y deja las tiendas y categorías del seed. */
export async function resetUserData(app: INestApplication): Promise<void> {
  await app
    .get(PrismaService)
    .$executeRawUnsafe(
      'TRUNCATE "User", "SearchQuery", "AiUsage", "ProductOffer", "Product", "PriceHistory" CASCADE',
    );
}
