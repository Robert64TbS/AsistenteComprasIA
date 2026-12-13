import { AiProviderError, type AiProviderName } from '../domain/ai-provider';

/** Clases de error que exponen los SDK oficiales de OpenAI y Anthropic (misma jerarquía). */
export interface SdkErrorClasses {
  APIError: abstract new (
    ...args: never[]
  ) => Error & { status?: number | undefined; headers?: Headers | undefined };
  APIUserAbortError: abstract new (...args: never[]) => Error;
  APIConnectionTimeoutError: abstract new (...args: never[]) => Error;
  APIConnectionError: abstract new (...args: never[]) => Error;
}

function retryAfterMs(headers: Headers | undefined): number | undefined {
  const value = headers?.get('retry-after');
  if (!value) return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : undefined;
}

/** Traduce un error del SDK a `AiProviderError` (AI_ARCHITECTURE.md §8). */
export function mapSdkError(
  error: unknown,
  provider: AiProviderName,
  classes: SdkErrorClasses,
): AiProviderError {
  if (error instanceof AiProviderError) return error;
  if (error instanceof classes.APIUserAbortError) {
    return new AiProviderError('ABORTED', provider, { cause: error });
  }
  if (error instanceof classes.APIConnectionTimeoutError) {
    return new AiProviderError('TIMEOUT', provider, { cause: error });
  }
  if (error instanceof classes.APIConnectionError) {
    return new AiProviderError('UNAVAILABLE', provider, { cause: error });
  }
  if (error instanceof classes.APIError) {
    const status = error.status ?? 0;
    if (status === 401 || status === 403)
      return new AiProviderError('AUTH', provider, { cause: error });
    if (status === 408) return new AiProviderError('TIMEOUT', provider, { cause: error });
    if (status === 429) {
      const wait = retryAfterMs(error.headers);
      return new AiProviderError('RATE_LIMITED', provider, {
        cause: error,
        ...(wait === undefined ? {} : { retryAfterMs: wait }),
      });
    }
    if (status >= 500) return new AiProviderError('UNAVAILABLE', provider, { cause: error });
    return new AiProviderError('BAD_REQUEST', provider, { cause: error });
  }
  return new AiProviderError('UNAVAILABLE', provider, { cause: error });
}

/** Intenta leer JSON del texto final; `undefined` si no es JSON. */
export function parseJsonOrUndefined(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
}
