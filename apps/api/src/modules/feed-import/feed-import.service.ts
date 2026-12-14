import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NormalizedOffer } from '@asistente-compras/shared';
import type Redis from 'ioredis';
import type { Env, FeedStoreConfig } from '../../config/env.schema';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { REDIS_CLIENT } from '../../infrastructure/redis/redis.constants';
import {
  FEED_CONFIGS,
  feedLockKey,
  mapFeedRow,
  parseDelimited,
  readFeedStatus,
  REQUIRED_FEED_COLUMNS,
  writeFeedStatus,
  type FeedImportStatus,
} from '../integrations';
import { ProductCatalogService } from '../product-catalog/product-catalog.service';
import { downloadFeed, FeedImportError } from './feed-download';

const UPSERT_CHUNK = 200;
/** Más rechazos que esto y el feed se considera roto: no se aplica nada. */
const MAX_REJECTED_RATIO = 0.5;
/** Si el feed trae menos de esta fracción de lo que trajo la última vez, no se aplica. */
const MIN_SIZE_RATIO = 0.3;

export interface FeedImportOptions {
  /** Aplica aunque el feed venga mucho más chico que la vez anterior. */
  force?: boolean;
}

export type FeedImportResult = FeedImportStatus | { skipped: true; reason: string };

/**
 * Importa feeds autorizados a `ProductOffer` (Fase 10). Lo que deja de venir en el feed se
 * marca agotado y deja de salir en las búsquedas. Si el feed llega roto o mucho más chico, no
 * se toca nada y la búsqueda sigue con la última importación buena.
 */
@Injectable()
export class FeedImportService {
  private readonly logger = new Logger(FeedImportService.name);

  constructor(
    @Inject(FEED_CONFIGS) private readonly feeds: FeedStoreConfig[],
    private readonly prisma: PrismaService,
    private readonly catalog: ProductCatalogService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly config: ConfigService<Env, true>,
  ) {}

  list(): FeedStoreConfig[] {
    return this.feeds;
  }

  async importStore(code: string, options: FeedImportOptions = {}): Promise<FeedImportResult> {
    const feed = this.feeds.find((candidate) => candidate.code === code);
    if (!feed) throw new Error(`No hay un feed configurado con el código ${code}`);

    const timeoutMs = this.config.get('FEED_FETCH_TIMEOUT_MS', { infer: true });
    const lockToken = randomUUID();
    const lockSeconds = Math.ceil(timeoutMs / 1000) + 900;
    const locked = await this.redis.set(feedLockKey(code), lockToken, 'EX', lockSeconds, 'NX');
    if (locked !== 'OK') return { skipped: true, reason: 'Ya hay una importación en curso' };

    const previous = await readFeedStatus(this.redis, code);
    const importedAt = new Date();
    try {
      const status = await this.run(feed, importedAt, previous, options);
      await writeFeedStatus(this.redis, code, status);
      this.logger.log({ code, ...status, sampleRejections: undefined }, 'Feed importado');
      return status;
    } catch (error) {
      const message =
        error instanceof FeedImportError ? error.message : 'Error inesperado al importar';
      if (!(error instanceof FeedImportError)) {
        this.logger.error({ err: error, code }, 'Error inesperado al importar un feed');
      } else {
        this.logger.warn({ code, reason: message }, 'Importación de feed no aplicada');
      }
      const status: FeedImportStatus = {
        ok: false,
        importedAt: importedAt.toISOString(),
        lastSuccessAt: previous?.lastSuccessAt ?? null,
        rows: 0,
        imported: 0,
        rejected: 0,
        retired: 0,
        error: message,
        sampleRejections: error instanceof FeedRejectedError ? error.samples : [],
      };
      await writeFeedStatus(this.redis, code, status);
      return status;
    } finally {
      if ((await this.redis.get(feedLockKey(code))) === lockToken) {
        await this.redis.del(feedLockKey(code));
      }
    }
  }

  private async run(
    feed: FeedStoreConfig,
    importedAt: Date,
    previous: FeedImportStatus | null,
    options: FeedImportOptions,
  ): Promise<FeedImportStatus> {
    const text = await downloadFeed(feed.url, {
      timeoutMs: this.config.get('FEED_FETCH_TIMEOUT_MS', { infer: true }),
      maxBytes: this.config.get('FEED_MAX_BYTES', { infer: true }),
    });
    const table = parseDelimited(text);
    const missing = REQUIRED_FEED_COLUMNS.filter((column) => !table.headers.includes(column));
    if (missing.length) {
      throw new FeedImportError(`Faltan columnas en el feed: ${missing.join(', ')}`);
    }

    const offers: NormalizedOffer[] = [];
    const seen = new Set<string>();
    const rejections: string[] = [];
    for (const row of table.rows) {
      const result = mapFeedRow(row.values, feed, importedAt);
      if (!result.ok) {
        rejections.push(`línea ${String(row.line)}: ${result.reason}`);
      } else if (seen.has(result.offer.externalId)) {
        rejections.push(`línea ${String(row.line)}: id repetido`);
      } else {
        seen.add(result.offer.externalId);
        offers.push(result.offer);
      }
    }
    const rows = table.rows.length;
    const samples = rejections.slice(0, 10);
    if (!offers.length) throw new FeedRejectedError('El feed no trae ofertas válidas', samples);
    if (rejections.length / rows > MAX_REJECTED_RATIO) {
      throw new FeedRejectedError(
        `El feed tiene demasiadas filas inválidas (${String(rejections.length)} de ${String(rows)})`,
        samples,
      );
    }
    if (
      !options.force &&
      previous?.ok &&
      previous.imported > 0 &&
      offers.length < previous.imported * MIN_SIZE_RATIO
    ) {
      throw new FeedRejectedError(
        `El feed trae ${String(offers.length)} ofertas y la vez anterior ${String(previous.imported)}; no se aplicó (usa --force si es correcto)`,
        samples,
      );
    }

    const store = await this.prisma.store.upsert({
      where: { code: feed.code },
      // Si un admin la deshabilitó, no se cambia el estado: solo se crea la primera vez.
      update: {},
      create: {
        code: feed.code,
        name: feed.name,
        country: 'PE',
        currency: feed.currency,
        websiteUrl: feed.websiteUrl,
        integrationStatus: 'ACTIVE',
        notes: 'Catálogo por feed autorizado (FEED_STORES).',
      },
      select: { id: true },
    });
    const storeIds = new Map([[feed.code, store.id]]);
    let imported = 0;
    for (let i = 0; i < offers.length; i += UPSERT_CHUNK) {
      const saved = await this.catalog.upsertOffers(offers.slice(i, i + UPSERT_CHUNK), storeIds);
      imported += saved.size;
    }
    const retired = await this.prisma.productOffer.updateMany({
      where: {
        storeId: store.id,
        fetchedAt: { lt: importedAt },
        availability: { not: 'OUT_OF_STOCK' },
      },
      data: { availability: 'OUT_OF_STOCK' },
    });

    return {
      ok: true,
      importedAt: importedAt.toISOString(),
      lastSuccessAt: importedAt.toISOString(),
      rows,
      imported,
      rejected: rejections.length,
      retired: retired.count,
      error: null,
      sampleRejections: samples,
    };
  }
}

class FeedRejectedError extends FeedImportError {
  constructor(
    message: string,
    readonly samples: string[],
  ) {
    super(message);
  }
}
