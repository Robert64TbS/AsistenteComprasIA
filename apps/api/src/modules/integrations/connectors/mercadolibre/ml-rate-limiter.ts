import type Redis from 'ioredis';

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason as Error);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Límite de peticiones por segundo a ML compartido entre instancias: una ventana fija de un
 * segundo en Redis (`INCR`). Si el segundo está lleno, espera al siguiente. Simple y suficiente
 * para el volumen del MVP; el 429 de ML sigue respetándose aparte (`Retry-After`).
 */
export class MlRateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly maxPerSecond: number,
    private readonly keyPrefix = 'ml:rate',
  ) {}

  async acquire(signal: AbortSignal, now: () => number = Date.now): Promise<void> {
    for (;;) {
      const current = now();
      const second = Math.floor(current / 1000);
      const key = `${this.keyPrefix}:${String(second)}`;
      const count = await this.redis.incr(key);
      if (count === 1) await this.redis.expire(key, 2);
      if (count <= this.maxPerSecond) return;
      await sleep((second + 1) * 1000 - current + 5, signal);
    }
  }
}
