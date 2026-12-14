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
import { REDIS_CLIENT } from '../../infrastructure/redis/redis.constants';
import { readFeedStatus } from '../integrations';
import { FeedImportService } from './feed-import.service';

/** Espera tras arrancar antes de la primera importación (que la API ya esté sirviendo). */
const FIRST_RUN_DELAY_MS = 15_000;

/**
 * Importa cada feed cada `refreshMinutes`. Con varias instancias de la API, el candado en
 * Redis de `FeedImportService` evita que dos importen el mismo feed a la vez.
 */
@Injectable()
export class FeedSchedulerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(FeedSchedulerService.name);
  private readonly timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly imports: FeedImportService,
    private readonly config: ConfigService<Env, true>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  onApplicationBootstrap(): void {
    const flag: boolean | undefined = this.config.get('FEED_SCHEDULER_ENABLED', { infer: true });
    const enabled = flag ?? this.config.get('NODE_ENV', { infer: true }) !== 'test';
    const feeds = this.imports.list();
    if (!enabled || !feeds.length) return;

    for (const feed of feeds) {
      const intervalMs = feed.refreshMinutes * 60_000;
      const tick = async () => {
        try {
          // Si otra instancia ya importó hace poco, no se repite.
          const status = await readFeedStatus(this.redis, feed.code);
          const age = status ? Date.now() - new Date(status.importedAt).getTime() : Infinity;
          if (age < intervalMs * 0.9) return;
          await this.imports.importStore(feed.code);
        } catch (error) {
          this.logger.error({ err: error, code: feed.code }, 'Falló la importación programada');
        }
      };
      const first = setTimeout(() => void tick(), FIRST_RUN_DELAY_MS);
      const repeat = setInterval(() => void tick(), intervalMs);
      first.unref();
      repeat.unref();
      this.timers.push(first, repeat);
    }
    this.logger.log({ feeds: feeds.map((feed) => feed.code) }, 'Importación de feeds programada');
  }

  onApplicationShutdown(): void {
    for (const timer of this.timers) clearTimeout(timer);
  }
}
