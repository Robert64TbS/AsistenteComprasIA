import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import type { Env, FeedStoreConfig } from '../../config/env.schema';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { REDIS_CLIENT } from '../../infrastructure/redis/redis.constants';
import { DemoStoreProvider } from './connectors/demo/demo-store.provider';
import { FeedStoreProvider } from './connectors/feed/feed-store.provider';
import { MercadoLibreStoreProvider } from './connectors/mercadolibre/mercadolibre-store.provider';
import { MercadoLibreClient } from './connectors/mercadolibre/mercadolibre.client';
import { UnavailableStoreProvider } from './connectors/unavailable/unavailable-store.provider';
import type { StoreProvider } from './domain/store-provider';
import { FEED_CONFIGS, STORE_PROVIDERS } from './integrations.constants';
import { StoreProviderRegistry } from './store-provider.registry';

@Module({
  providers: [
    MercadoLibreClient,
    MercadoLibreStoreProvider,
    {
      provide: FEED_CONFIGS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): FeedStoreConfig[] =>
        config.get('FEED_STORES', { infer: true }),
    },
    {
      provide: STORE_PROVIDERS,
      inject: [MercadoLibreStoreProvider, FEED_CONFIGS, PrismaService, REDIS_CLIENT],
      useFactory: (
        mercadoLibre: MercadoLibreStoreProvider,
        feeds: FeedStoreConfig[],
        prisma: PrismaService,
        redis: Redis,
      ): StoreProvider[] => [
        new DemoStoreProvider(),
        mercadoLibre,
        new UnavailableStoreProvider('falabella_pe'),
        new UnavailableStoreProvider('sodimac_pe'),
        ...feeds.map((feed) => new FeedStoreProvider(feed, prisma, redis)),
      ],
    },
    StoreProviderRegistry,
  ],
  exports: [StoreProviderRegistry, FEED_CONFIGS],
})
export class IntegrationsModule {}
