import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type Redis from 'ioredis';
import { validateEnv, type Env } from './config/env.schema';
import { AccessTokenModule } from './infrastructure/auth/access-token.module';
import { EventsModule } from './infrastructure/events/events.module';
import { LoggerModule } from './infrastructure/logger/logger.module';
import { PrismaModule } from './infrastructure/prisma/prisma.module';
import { REDIS_CLIENT } from './infrastructure/redis/redis.constants';
import { RedisModule } from './infrastructure/redis/redis.module';
import { AiAssistantModule } from './modules/ai-assistant/ai-assistant.module';
import { AuthModule } from './modules/auth/auth.module';
import { ConversationsModule } from './modules/conversations/conversations.module';
import { FavoritesModule } from './modules/favorites/favorites.module';
import { AlertsModule } from './modules/alerts/alerts.module';
import { MatchReviewModule } from './modules/match-review/match-review.module';
import { RecommendationsModule } from './modules/recommendations/recommendations.module';
import { FeedImportModule } from './modules/feed-import/feed-import.module';
import { HealthModule } from './modules/health/health.module';
import { PriceComparisonModule } from './modules/price-comparison/price-comparison.module';
import { ProductCatalogModule } from './modules/product-catalog/product-catalog.module';
import { ProductSearchModule } from './modules/product-search/product-search.module';
import { UsersModule } from './modules/users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ['.env'],
      validate: validateEnv,
    }),
    LoggerModule,
    EventsModule,
    PrismaModule,
    AccessTokenModule,
    RedisModule,
    ThrottlerModule.forRootAsync({
      inject: [ConfigService, REDIS_CLIENT],
      useFactory: (config: ConfigService<Env, true>, redis: Redis) => ({
        throttlers: [
          {
            ttl: config.get('THROTTLE_TTL_MS', { infer: true }),
            limit: config.get('THROTTLE_LIMIT', { infer: true }),
          },
        ],
        // Contadores en Redis: el límite se comparte entre instancias de la API.
        storage: new ThrottlerStorageRedisService(redis),
      }),
    }),
    HealthModule,
    UsersModule,
    AuthModule,
    ProductCatalogModule,
    ProductSearchModule,
    PriceComparisonModule,
    FavoritesModule,
    FeedImportModule,
    AlertsModule,
    RecommendationsModule,
    MatchReviewModule,
    ConversationsModule,
    AiAssistantModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
