export type ProviderErrorKind =
  /** Sin mecanismo de acceso autorizado (Falabella, Sodimac). */
  | 'unavailable'
  /** Falta configuración (credenciales). */
  | 'not_configured'
  /** La tienda respondió con un error HTTP. */
  | 'http'
  /** La respuesta no tenía el formato esperado. */
  | 'invalid_response'
  /** Fallo de red o timeout. */
  | 'network';

export interface ProviderErrorOptions {
  status?: number | undefined;
  /** Si conviene reintentar (5xx, 429, red). Nunca en 4xx. */
  transient?: boolean | undefined;
  retryAfterMs?: number | undefined;
  /** Abre el circuit breaker por este tiempo aunque no se llegue al umbral (403 de ML). */
  openCircuitForMs?: number | undefined;
  cause?: unknown;
}

/** Error de un conector. El mensaje es interno: nunca llega al usuario. */
export class ProviderError extends Error {
  readonly status: number | undefined;
  readonly transient: boolean;
  readonly retryAfterMs: number | undefined;
  readonly openCircuitForMs: number | undefined;

  constructor(
    readonly storeCode: string,
    readonly kind: ProviderErrorKind,
    message: string,
    options: ProviderErrorOptions = {},
  ) {
    super(message, { cause: options.cause });
    this.name = 'ProviderError';
    this.status = options.status;
    this.transient = options.transient ?? false;
    this.retryAfterMs = options.retryAfterMs;
    this.openCircuitForMs = options.openCircuitForMs;
  }

  /** Clasifica un status HTTP: 429 y 5xx son transitorios. */
  static fromHttpStatus(
    storeCode: string,
    status: number,
    message: string,
    retryAfterMs?: number,
  ): ProviderError {
    return new ProviderError(storeCode, 'http', message, {
      status,
      transient: status === 429 || status >= 500,
      retryAfterMs,
    });
  }
}

export class ProviderUnavailableError extends ProviderError {
  constructor(storeCode: string) {
    super(storeCode, 'unavailable', `La tienda ${storeCode} no tiene integración autorizada`);
    this.name = 'ProviderUnavailableError';
  }
}

/** Lee `Retry-After` (segundos o fecha HTTP) en milisegundos. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}
