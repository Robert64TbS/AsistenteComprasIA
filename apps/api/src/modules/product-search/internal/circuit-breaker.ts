import type Redis from 'ioredis';

export interface CircuitBreakerOptions {
  /** Fallos seguidos que abren el circuito. */
  threshold: number;
  openMs: number;
  /** Ventana en la que se cuentan los fallos seguidos. */
  failureWindowMs: number;
}

const key = (storeCode: string) => `store:${storeCode}:circuit`;

/**
 * Circuit breaker por tienda con estado en Redis (ARCHITECTURE.md §6), compartido entre
 * instancias. Tras `threshold` fallos seguidos la tienda se omite durante `openMs`; un error
 * puede pedir abrirlo directamente (403 de la búsqueda pública de ML: 6 h).
 */
export class CircuitBreaker {
  constructor(
    private readonly redis: Redis,
    private readonly options: CircuitBreakerOptions,
  ) {}

  /** Milisegundos que le quedan abierto, o 0 si está cerrado. */
  async remainingOpenMs(storeCode: string, now = Date.now()): Promise<number> {
    const openUntil = Number(await this.redis.hget(key(storeCode), 'openUntil'));
    return Number.isFinite(openUntil) && openUntil > now ? openUntil - now : 0;
  }

  async onSuccess(storeCode: string): Promise<void> {
    await this.redis.del(key(storeCode));
  }

  /** Devuelve true si este fallo abrió el circuito. */
  async onFailure(storeCode: string, openForMs?: number, now = Date.now()): Promise<boolean> {
    const circuitKey = key(storeCode);
    const failures = await this.redis.hincrby(circuitKey, 'failures', 1);
    if (openForMs === undefined && failures < this.options.threshold) {
      await this.redis.pexpire(circuitKey, this.options.failureWindowMs);
      return false;
    }
    const duration = openForMs ?? this.options.openMs;
    await this.redis
      .multi()
      .hset(circuitKey, { failures: 0, openUntil: now + duration })
      .pexpire(circuitKey, duration)
      .exec();
    return true;
  }
}
