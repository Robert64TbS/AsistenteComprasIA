import { ProviderError } from '../../integrations';

export interface RetryOptions {
  maxRetries: number;
  /** Momento (epoch ms) a partir del cual no se empieza otro intento. */
  deadline: number;
  signal: AbortSignal;
  baseDelayMs?: number;
  random?: () => number;
}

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
 * Reintenta solo errores transitorios de un conector (5xx, 429, red), con backoff exponencial
 * y jitter, respetando `Retry-After` y sin pasarse del deadline de la tienda.
 */
export async function withRetry<T>(run: () => Promise<T>, options: RetryOptions): Promise<T> {
  const base = options.baseDelayMs ?? 250;
  const random = options.random ?? Math.random;
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      const retryable = error instanceof ProviderError && error.transient;
      if (!retryable || attempt >= options.maxRetries || options.signal.aborted) throw error;
      const backoff = base * 2 ** attempt * (0.5 + random());
      const delay = Math.max(error.retryAfterMs ?? 0, backoff);
      // Si la espera no cabe en el tiempo de la tienda, no tiene sentido reintentar.
      if (Date.now() + delay >= options.deadline) throw error;
      await sleep(delay, options.signal);
    }
  }
}
