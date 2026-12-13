import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { StoreSearchStatus } from '@asistente-compras/shared';
import type { Env } from '../../config/env.schema';
import type { IntegrationStatus } from '../../infrastructure/prisma/generated/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import type { StoreProvider } from './domain/store-provider';
import { STORE_PROVIDERS } from './integrations.constants';

export interface StoreInfo {
  id: string;
  code: string;
  name: string;
  websiteUrl: string;
  notes: string | null;
  integrationStatus: IntegrationStatus;
}

export interface SearchTarget {
  provider: StoreProvider;
  store: StoreInfo;
}

export interface SearchPlan {
  targets: SearchTarget[];
  /** Tiendas que no se consultan, con el motivo para el usuario. */
  skipped: StoreSearchStatus[];
}

const STORE_CACHE_MS = 30_000;

/**
 * Decide qué conectores se consultan. Solo las tiendas ACTIVE o DEGRADED (y DEMO si está
 * habilitada) con conector registrado; el resto se informa en `storeStatuses`.
 */
@Injectable()
export class StoreProviderRegistry {
  private readonly logger = new Logger(StoreProviderRegistry.name);
  private readonly providers: Map<string, StoreProvider>;
  private readonly demoEnabled: boolean;
  private cache: { at: number; stores: StoreInfo[] } | null = null;

  constructor(
    @Inject(STORE_PROVIDERS) providers: StoreProvider[],
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.providers = new Map(providers.map((provider) => [provider.code, provider]));
    // Sin valor explícito: activa salvo en producción (D2).
    const demoFlag: boolean | undefined = config.get('ENABLE_DEMO_STORE', { infer: true });
    this.demoEnabled = demoFlag ?? config.get('NODE_ENV', { infer: true }) !== 'production';
  }

  isDemoEnabled(): boolean {
    return this.demoEnabled;
  }

  get(code: string): StoreProvider | undefined {
    return this.providers.get(code);
  }

  /** Tiendas de la BD (caché de 30 s: el estado lo cambia un admin, no cambia a cada rato). */
  async listStores(): Promise<StoreInfo[]> {
    if (this.cache && Date.now() - this.cache.at < STORE_CACHE_MS) return this.cache.stores;
    const stores = await this.prisma.store.findMany({
      select: {
        id: true,
        code: true,
        name: true,
        websiteUrl: true,
        notes: true,
        integrationStatus: true,
      },
      orderBy: { name: 'asc' },
    });
    for (const code of this.providers.keys()) {
      if (!stores.some((store) => store.code === code)) {
        this.logger.warn({ code }, 'Conector registrado sin tienda en la BD: no se consulta');
      }
    }
    this.cache = { at: Date.now(), stores };
    return stores;
  }

  /** Visible para el usuario: la tienda DEMO desaparece del todo si está deshabilitada. */
  isVisible(store: StoreInfo): boolean {
    return store.integrationStatus !== 'DEMO' || this.demoEnabled;
  }

  async planSearch(storeCodes?: string[]): Promise<SearchPlan> {
    const stores = (await this.listStores()).filter(
      (store) => this.isVisible(store) && (!storeCodes || storeCodes.includes(store.code)),
    );
    const plan: SearchPlan = { targets: [], skipped: [] };
    for (const store of stores) {
      const provider = this.providers.get(store.code);
      const searchable = ['ACTIVE', 'DEGRADED', 'DEMO'].includes(store.integrationStatus);
      if (searchable && provider?.capabilities.search) {
        plan.targets.push({ provider, store });
        continue;
      }
      plan.skipped.push({
        storeCode: store.code,
        storeName: store.name,
        status: store.integrationStatus === 'DISABLED' ? 'skipped' : 'not_configured',
        message:
          store.integrationStatus === 'DISABLED'
            ? `${store.name} está desactivada por ahora.`
            : `Aún no tenemos acceso autorizado a los productos de ${store.name}.`,
        resultCount: 0,
        durationMs: 0,
      });
    }
    return plan;
  }

  /** Para tests y para cuando un admin cambia el estado de una tienda. */
  invalidate(): void {
    this.cache = null;
  }
}
