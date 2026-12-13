import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import type { z } from 'zod';
import type { Env } from '../../../../config/env.schema';
import { REDIS_CLIENT } from '../../../../infrastructure/redis/redis.constants';
import { ProviderError, parseRetryAfter } from '../../domain/provider-errors';
import { ML_STORE_CODE } from './ml-mapper';
import { MlRateLimiter } from './ml-rate-limiter';
import { MlTokenResponseSchema } from './ml.schemas';

const TOKEN_KEY = 'ml:app-token';
const TOKEN_LOCK_KEY = 'ml:app-token:lock';
const TOKEN_LOCK_MS = 10_000;
/** El token se renueva un minuto antes de vencer. */
const TOKEN_MARGIN_SECONDS = 60;

/** Liberar el lock solo si sigue siendo nuestro. */
const RELEASE_LOCK = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

export interface MlGetOptions {
  signal: AbortSignal;
}

/**
 * Cliente HTTP de la API de Mercado Libre: token de aplicación (`client_credentials`) guardado
 * en Redis y renovado por un solo proceso (lock), límite de peticiones por segundo, errores
 * convertidos a `ProviderError` y respuestas validadas con zod. No conoce el motor ni la BD.
 */
@Injectable()
export class MercadoLibreClient {
  private readonly logger = new Logger(MercadoLibreClient.name);
  private readonly baseUrl: string;
  private readonly clientId: string | undefined;
  private readonly clientSecret: string | undefined;
  private readonly limiter: MlRateLimiter;

  constructor(
    config: ConfigService<Env, true>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {
    this.baseUrl = config.get('ML_API_BASE_URL', { infer: true }).replace(/\/$/, '');
    this.clientId = config.get('ML_CLIENT_ID', { infer: true });
    this.clientSecret = config.get('ML_CLIENT_SECRET', { infer: true });
    this.limiter = new MlRateLimiter(redis, config.get('ML_MAX_RPS', { infer: true }));
  }

  get configured(): boolean {
    return Boolean(this.clientId && this.clientSecret);
  }

  /** GET autenticado con validación de la respuesta. Un 401 renueva el token y reintenta una vez. */
  async get<S extends z.ZodType>(
    path: string,
    schema: S,
    options: MlGetOptions,
  ): Promise<z.infer<S>> {
    let token = await this.getToken(options.signal);
    let response = await this.request(path, token, options);
    if (response.status === 401) {
      await this.redis.del(TOKEN_KEY);
      token = await this.getToken(options.signal);
      response = await this.request(path, token, options);
    }
    if (!response.ok) throw await this.httpError(response, path);

    const body: unknown = await response.json().catch(() => undefined);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new ProviderError(
        ML_STORE_CODE,
        'invalid_response',
        `Respuesta inesperada de ML en ${path}`,
        {
          cause: parsed.error,
        },
      );
    }
    return parsed.data;
  }

  /** Comprueba que haya credenciales y que ML entregue un token. */
  async ping(signal: AbortSignal): Promise<void> {
    await this.getToken(signal);
  }

  private async request(path: string, token: string, options: MlGetOptions): Promise<Response> {
    await this.limiter.acquire(options.signal);
    try {
      return await fetch(`${this.baseUrl}${path}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: options.signal,
      });
    } catch (error) {
      if (options.signal.aborted) throw error;
      throw new ProviderError(ML_STORE_CODE, 'network', `Fallo de red llamando a ML (${path})`, {
        transient: true,
        cause: error,
      });
    }
  }

  private async httpError(response: Response, path: string): Promise<ProviderError> {
    const detail = await response.text().catch(() => '');
    const message = `ML respondió ${String(response.status)} en ${path}: ${detail.slice(0, 200)}`;
    return ProviderError.fromHttpStatus(
      ML_STORE_CODE,
      response.status,
      message,
      parseRetryAfter(response.headers.get('retry-after')),
    );
  }

  private async getToken(signal: AbortSignal): Promise<string> {
    if (!this.clientId || !this.clientSecret) {
      throw new ProviderError(
        ML_STORE_CODE,
        'not_configured',
        'Faltan ML_CLIENT_ID y ML_CLIENT_SECRET',
      );
    }
    const cached = await this.redis.get(TOKEN_KEY);
    if (cached) return cached;

    const lockId = randomUUID();
    const locked = await this.redis.set(TOKEN_LOCK_KEY, lockId, 'PX', TOKEN_LOCK_MS, 'NX');
    if (locked !== 'OK') return this.waitForToken(signal);
    try {
      return await this.fetchToken(this.clientId, this.clientSecret, signal);
    } finally {
      await this.redis.eval(RELEASE_LOCK, 1, TOKEN_LOCK_KEY, lockId);
    }
  }

  /** Otro proceso está pidiendo el token: esperar a que lo guarde. */
  private async waitForToken(signal: AbortSignal): Promise<string> {
    for (let attempt = 0; attempt < 30; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (signal.aborted) throw signal.reason as Error;
      const token = await this.redis.get(TOKEN_KEY);
      if (token) return token;
    }
    throw new ProviderError(ML_STORE_CODE, 'network', 'No llegó el token de ML a tiempo', {
      transient: true,
    });
  }

  private async fetchToken(
    clientId: string,
    clientSecret: string,
    signal: AbortSignal,
  ): Promise<string> {
    await this.limiter.acquire(signal);
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/oauth/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: clientId,
          client_secret: clientSecret,
        }),
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new ProviderError(ML_STORE_CODE, 'network', 'Fallo de red pidiendo el token de ML', {
        transient: true,
        cause: error,
      });
    }
    if (!response.ok) {
      // 400/401 aquí = credenciales mal configuradas: no se reintenta.
      this.logger.error({ status: response.status }, 'ML rechazó las credenciales de la app');
      throw ProviderError.fromHttpStatus(
        ML_STORE_CODE,
        response.status,
        `ML rechazó el pedido de token (${String(response.status)})`,
        parseRetryAfter(response.headers.get('retry-after')),
      );
    }
    const parsed = MlTokenResponseSchema.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success) {
      throw new ProviderError(
        ML_STORE_CODE,
        'invalid_response',
        'Respuesta de token de ML inesperada',
      );
    }
    const ttl = Math.max(30, parsed.data.expires_in - TOKEN_MARGIN_SECONDS);
    await this.redis.set(TOKEN_KEY, parsed.data.access_token, 'EX', ttl);
    return parsed.data.access_token;
  }
}
