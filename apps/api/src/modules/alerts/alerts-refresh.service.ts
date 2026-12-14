import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import type { Env } from '../../config/env.schema';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { REDIS_CLIENT } from '../../infrastructure/redis/redis.constants';
import { StoreProviderRegistry } from '../integrations';
import { ProductCatalogService } from '../product-catalog';

const LOCK_KEY = 'alerts:refresh:lock';
const DETAIL_TIMEOUT_MS = 10_000;
const QUERYABLE = new Set(['ACTIVE', 'DEGRADED', 'DEMO']);

export interface RefreshResult {
  checked: number;
  updated: number;
  failed: number;
  skipped: boolean;
}

/**
 * Las ofertas de Mercado Libre solo se actualizan cuando alguien las busca. Para que una alerta
 * no espere a eso, cada `ALERT_REFRESH_MINUTES` se vuelven a consultar en la tienda las ofertas
 * con alertas activas cuyos datos tienen más de `ALERT_STALE_HOURS`. Al guardarlas, el catálogo
 * emite `offer.updated` y `AlertsService` dispara lo que corresponda.
 */
@Injectable()
export class AlertsRefreshService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(AlertsRefreshService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: StoreProviderRegistry,
    private readonly catalog: ProductCatalogService,
    private readonly config: ConfigService<Env, true>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  onApplicationBootstrap(): void {
    const flag: boolean | undefined = this.config.get('ALERT_REFRESH_ENABLED', { infer: true });
    if (!(flag ?? this.config.get('NODE_ENV', { infer: true }) !== 'test')) return;
    const minutes = this.config.get('ALERT_REFRESH_MINUTES', { infer: true });
    this.timer = setInterval(() => {
      this.refreshStale().catch((error: unknown) => {
        this.logger.error({ err: error }, 'Falló la revisión de alertas');
      });
    }, minutes * 60_000);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async refreshStale(): Promise<RefreshResult> {
    const intervalMs = this.config.get('ALERT_REFRESH_MINUTES', { infer: true }) * 60_000;
    const lock = await this.redis.set(LOCK_KEY, '1', 'PX', intervalMs, 'NX');
    if (lock !== 'OK') return { checked: 0, updated: 0, failed: 0, skipped: true };
    try {
      return await this.run();
    } finally {
      await this.redis.del(LOCK_KEY);
    }
  }

  private async run(): Promise<RefreshResult> {
    const staleBefore = new Date(
      Date.now() - this.config.get('ALERT_STALE_HOURS', { infer: true }) * 3_600_000,
    );
    const offers = await this.prisma.productOffer.findMany({
      where: { fetchedAt: { lt: staleBefore }, priceAlerts: { some: { active: true } } },
      select: {
        externalId: true,
        store: { select: { id: true, code: true, integrationStatus: true } },
      },
      orderBy: { fetchedAt: 'asc' },
      take: this.config.get('ALERT_REFRESH_BATCH', { infer: true }),
    });
    const result: RefreshResult = { checked: 0, updated: 0, failed: 0, skipped: false };
    for (const offer of offers) {
      const provider = this.registry.get(offer.store.code);
      if (!provider?.capabilities.details || !QUERYABLE.has(offer.store.integrationStatus)) {
        continue;
      }
      result.checked++;
      try {
        const fresh = await provider.getProductDetails(offer.externalId, {
          signal: AbortSignal.timeout(DETAIL_TIMEOUT_MS),
          requestId: `alerts-${randomUUID()}`,
          limit: 1,
        });
        if (!fresh) continue;
        const saved = await this.catalog.upsertOffers(
          [fresh],
          new Map([[offer.store.code, offer.store.id]]),
        );
        if (saved.size > 0) result.updated++;
      } catch (error) {
        result.failed++;
        this.logger.warn(
          { err: error, store: offer.store.code, externalId: offer.externalId },
          'No se pudo actualizar una oferta con alerta',
        );
      }
    }
    if (result.checked > 0) this.logger.log(result, 'Revisión de alertas');
    return result;
  }
}
