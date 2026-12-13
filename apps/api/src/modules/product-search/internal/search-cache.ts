import type Redis from 'ioredis';
import type { StoreSearchStatus } from '@asistente-compras/shared';

/** Lo que se guarda en Redis: el ranking completo (todas las páginas) y el estado por tienda. */
export interface CachedSearch {
  searchId: string | null;
  offerIds: string[];
  storeStatuses: StoreSearchStatus[];
}

const key = (hash: string) => `search:${hash}`;

export class SearchCache {
  constructor(private readonly redis: Redis) {}

  async get(hash: string): Promise<CachedSearch | null> {
    const raw = await this.redis.get(key(hash));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as CachedSearch;
    } catch {
      return null;
    }
  }

  async set(hash: string, entry: CachedSearch, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return;
    await this.redis.set(key(hash), JSON.stringify(entry), 'EX', ttlSeconds);
  }
}
