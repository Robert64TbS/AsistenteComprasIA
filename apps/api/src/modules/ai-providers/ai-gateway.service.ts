import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { DomainError } from '../../common/errors/domain-error';
import type { Env } from '../../config/env.schema';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { REDIS_CLIENT } from '../../infrastructure/redis/redis.constants';
import { AI_PROVIDER } from './ai-providers.constants';
import {
  AiProviderError,
  type AIProvider,
  type AiChatRequest,
  type AiChatResponse,
} from './domain/ai-provider';
import { computeCostUsd } from './internal/pricing';

export type AiPurpose = 'chat' | 'title' | 'extraction' | 'matching';

export interface AiCallContext {
  userId: string;
  conversationId?: string | undefined;
  purpose: AiPurpose;
}

/** 2 días: la clave del día anterior sigue legible un rato tras medianoche. */
const BUDGET_KEY_TTL_SECONDS = 2 * 24 * 60 * 60;
const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' });

export const AI_BUDGET_EXCEEDED = 'AI_BUDGET_EXCEEDED';

/**
 * Punto único de llamada a la IA: comprueba el presupuesto diario (usuario y global, en Redis),
 * llama al proveedor activo y registra tokens, coste y latencia en `AiUsage`.
 */
@Injectable()
export class AiGatewayService {
  private readonly logger = new Logger(AiGatewayService.name);

  constructor(
    @Inject(AI_PROVIDER) private readonly provider: AIProvider,
    private readonly prisma: PrismaService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly config: ConfigService<Env, true>,
  ) {}

  get providerName(): AIProvider['name'] {
    return this.provider.name;
  }

  /** Lanza `AI_BUDGET_EXCEEDED` (429) si el usuario o el total del día llegaron al límite. */
  async assertWithinBudget(userId: string): Promise<void> {
    const [userKey, globalKey] = this.budgetKeys(userId);
    const [userUsed, globalUsed] = await this.redis.mget(userKey, globalKey);
    const userLimit = this.config.get('AI_DAILY_TOKEN_BUDGET_USER', { infer: true });
    const globalLimit = this.config.get('AI_DAILY_TOKEN_BUDGET_GLOBAL', { infer: true });
    if (Number(userUsed ?? 0) >= userLimit || Number(globalUsed ?? 0) >= globalLimit) {
      throw new DomainError(
        AI_BUDGET_EXCEEDED,
        'El asistente alcanzó su límite de uso de hoy. Puedes seguir buscando en el catálogo.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async chat(request: AiChatRequest, context: AiCallContext): Promise<AiChatResponse> {
    const startedAt = Date.now();
    try {
      const response = await this.provider.chat(request);
      await this.record(context, {
        model: response.model,
        inputTokens: response.usage.inputTokens,
        outputTokens: response.usage.outputTokens,
        costUsd: computeCostUsd(
          this.config.get('AI_PRICING_JSON', { infer: true }),
          response.model,
          response.usage,
        ),
        latencyMs: Date.now() - startedAt,
        success: true,
      });
      return response;
    } catch (error) {
      const providerError =
        error instanceof AiProviderError
          ? error
          : new AiProviderError('UNAVAILABLE', this.provider.name, { cause: error });
      this.logger.warn(
        {
          code: providerError.code,
          provider: providerError.provider,
          cause: String(providerError.cause),
        },
        'Fallo del proveedor de IA',
      );
      await this.record(context, {
        model: 'unknown',
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        latencyMs: Date.now() - startedAt,
        success: false,
      });
      throw providerError;
    }
  }

  private async record(
    context: AiCallContext,
    entry: {
      model: string;
      inputTokens: number;
      outputTokens: number;
      costUsd: number;
      latencyMs: number;
      success: boolean;
    },
  ): Promise<void> {
    const tokens = entry.inputTokens + entry.outputTokens;
    try {
      await this.prisma.aiUsage.create({
        data: {
          userId: context.userId,
          conversationId: context.conversationId ?? null,
          provider: this.provider.name,
          model: entry.model,
          purpose: context.purpose,
          inputTokens: entry.inputTokens,
          outputTokens: entry.outputTokens,
          costUsd: entry.costUsd,
          latencyMs: entry.latencyMs,
          success: entry.success,
        },
      });
      if (tokens > 0) {
        const pipeline = this.redis.multi();
        for (const key of this.budgetKeys(context.userId)) {
          pipeline.incrby(key, tokens).expire(key, BUDGET_KEY_TTL_SECONDS);
        }
        await pipeline.exec();
      }
    } catch (error) {
      // El registro de uso no debe tumbar la respuesta al usuario.
      this.logger.error({ err: error }, 'No se pudo registrar el uso de IA');
    }
  }

  private budgetKeys(userId: string): [string, string] {
    const day = dayFormatter.format(new Date());
    return [`ai:budget:${userId}:${day}`, `ai:budget:global:${day}`];
  }
}
