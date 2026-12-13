import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AssistantTurnSchema,
  type AssistantTurn,
  type ChatStreamEvent,
  type ConversationMessage,
  type OfferSummary,
  type SearchCriteria,
} from '@asistente-compras/shared';
import type { Env } from '../../config/env.schema';
import type { Conversation } from '../../infrastructure/prisma/generated/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  AiGatewayService,
  type AiChatRequest,
  type AiChatResponse,
  type AiMessage,
} from '../ai-providers';
import {
  ConversationsService,
  readCriteria,
  type HistoryMessage,
} from '../conversations/conversations.service';
import { toProviderJsonSchema } from '../ai-providers';
import { profileFor } from './category-profiles';
import { extractAmounts } from './internal/amounts';
import { AssistantTools, TOOL_DEFINITIONS } from './internal/assistant-tools';
import { GroundingGuard } from './internal/grounding-guard';
import { PromptBuilder } from './internal/prompt-builder';

/** Máximo de rondas de tool calls por turno (AI_ARCHITECTURE.md §6). */
export const MAX_TOOL_ROUNDS = 3;
/** Llamadas al modelo por turno: rondas de tools + respuesta final + 1 corrección de formato. */
const MAX_MODEL_CALLS = MAX_TOOL_ROUNDS + 3;
/** Argumentos inválidos que se devuelven al modelo para que los corrija (§8). */
const MAX_INVALID_TOOL_ARGS = 1;
const LAST_OFFERS_IN_PROMPT = 8;

const RESPONSE_SCHEMA = {
  name: 'assistant_turn',
  schema: toProviderJsonSchema(AssistantTurnSchema),
};

const FALLBACK_MESSAGE =
  'No pude preparar una buena respuesta esta vez. ¿Me lo dices de otra forma? También puedes usar el catálogo con filtros.';
const CONTENT_FILTER_MESSAGE =
  'Prefiero no responder a eso. Si buscas algún producto, cuéntame qué necesitas y lo busco.';

export interface TurnInput {
  userId: string;
  conversation: Conversation;
  content: string;
  signal: AbortSignal;
  emit: (event: ChatStreamEvent) => void;
}

export interface TurnResult {
  message: ConversationMessage;
  /** Lo que el `GroundingGuard` quitó. Lo usan los evals para detectar invenciones. */
  groundingWarnings: string[];
}

interface TurnState {
  offers: OfferSummary[];
  invalidToolArgs: number;
  truncated: boolean;
}

/**
 * Orquesta un turno del chat: guarda el mensaje, arma el contexto (reglas + criterios + últimos
 * mensajes), deja que el modelo use las tools (máx. 3 rondas), valida la respuesta con zod
 * (1 reintento), la pasa por el `GroundingGuard` y la guarda.
 */
@Injectable()
export class AIOrchestratorService {
  private readonly logger = new Logger(AIOrchestratorService.name);
  private readonly prompts = new PromptBuilder();
  private readonly guard = new GroundingGuard();

  constructor(
    private readonly gateway: AiGatewayService,
    private readonly conversations: ConversationsService,
    private readonly tools: AssistantTools,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async runTurn(input: TurnInput): Promise<TurnResult> {
    const { conversation, userId, signal, emit } = input;
    const userMessage = await this.conversations.appendMessage(conversation.id, {
      role: 'USER',
      content: input.content,
    });
    await this.conversations.setTitleIfMissing(conversation, input.content);
    emit({ type: 'accepted', message: userMessage });
    emit({ type: 'status', stage: 'thinking' });

    const history = await this.conversations.recentHistory(
      conversation.id,
      this.config.get('AI_MAX_CONTEXT_MESSAGES', { infer: true }),
    );
    const criteria = readCriteria(conversation);
    const knownOffers = await this.conversations.knownOffers(conversation.id);
    const system = this.prompts.build({
      criteria,
      profile: profileFor(criteria.categorySlug),
      categories: await this.prisma.category.findMany({
        select: { slug: true, name: true },
        orderBy: { slug: 'asc' },
      }),
      lastOffers: knownOffers.slice(0, LAST_OFFERS_IN_PROMPT),
      today: new Intl.DateTimeFormat('es-PE', {
        dateStyle: 'full',
        timeZone: 'America/Lima',
      }).format(new Date()),
    });

    const state: TurnState = { offers: [], invalidToolArgs: 0, truncated: false };
    const rawTurn = await this.converse(system, toAiMessages(history), {
      userId,
      conversationId: conversation.id,
      signal,
      emit,
      state,
    });

    let finalCriteria: SearchCriteria = await this.conversations.getCriteria(conversation.id);
    if (rawTurn.criteriaUpdate) {
      try {
        finalCriteria = await this.conversations.applyCriteriaPatch(
          conversation.id,
          rawTurn.criteriaUpdate,
        );
        emit({ type: 'criteria', criteria: finalCriteria });
      } catch (error) {
        this.logger.warn({ err: error }, 'criteriaUpdate del modelo descartado');
      }
    }

    const { turn, warnings } = this.guard.apply(rawTurn, {
      offers: [...state.offers, ...knownOffers],
      userAmounts: [
        ...history.filter((m) => m.role === 'USER').flatMap((m) => extractAmounts(m.content)),
        ...extractAmounts(input.content),
        ...budgetAmounts(finalCriteria),
      ],
    });
    if (warnings.length) {
      this.logger.warn(
        { conversationId: conversation.id, warnings },
        'GroundingGuard modificó el turno',
      );
    }

    const assistantMessage = await this.conversations.appendMessage(conversation.id, {
      role: 'ASSISTANT',
      content: turn.message,
      structured: {
        ...turn,
        ...(state.truncated ? { truncated: true } : {}),
      },
    });
    emit({ type: 'turn', message: assistantMessage });
    return { message: assistantMessage, groundingWarnings: warnings };
  }

  /** Bucle modelo ↔ tools hasta tener un `AssistantTurn` válido (o un fallback seguro). */
  private async converse(
    system: string,
    messages: AiMessage[],
    context: {
      userId: string;
      conversationId: string;
      signal: AbortSignal;
      emit: (event: ChatStreamEvent) => void;
      state: TurnState;
    },
  ): Promise<AssistantTurn> {
    let toolRounds = 0;
    let formatRetries = 0;

    for (let call = 0; call < MAX_MODEL_CALLS; call++) {
      const request: AiChatRequest = {
        system,
        messages: [...messages],
        // Las tools no cambian dentro del turno: lo exigen el caché y el pensamiento preservado.
        tools: [...TOOL_DEFINITIONS],
        responseSchema: RESPONSE_SCHEMA,
        maxOutputTokens: this.config.get('AI_MAX_OUTPUT_TOKENS', { infer: true }),
        signal: context.signal,
      };
      const response = await this.gateway.chat(request, {
        userId: context.userId,
        conversationId: context.conversationId,
        purpose: 'chat',
      });
      messages.push(response.assistantMessage);

      if (response.toolCalls.length) {
        const overLimit = toolRounds >= MAX_TOOL_ROUNDS;
        if (!overLimit) toolRounds++;
        for (const toolCall of response.toolCalls) {
          messages.push(
            overLimit
              ? {
                  role: 'tool',
                  toolCallId: toolCall.id,
                  isError: true,
                  content: JSON.stringify({
                    error:
                      'Se alcanzó el límite de herramientas de este turno. Responde ya con lo que tienes.',
                  }),
                }
              : await this.runTool(toolCall, context),
          );
        }
        continue;
      }

      if (response.finishReason === 'content_filter') {
        return safeTurn(CONTENT_FILTER_MESSAGE);
      }
      if (response.finishReason === 'length') context.state.truncated = true;

      const parsed = parseTurn(response);
      if (parsed.success) return parsed.turn;

      if (formatRetries < 1 && response.finishReason !== 'length') {
        formatRetries++;
        messages.push({
          role: 'user',
          content: `Tu respuesta no cumple el formato JSON pedido (${parsed.error}). Responde de nuevo solo con el objeto JSON válido.`,
        });
        continue;
      }
      this.logger.warn(
        { conversationId: context.conversationId, error: parsed.error },
        'Salida del modelo inválida tras el reintento',
      );
      return safeTurn(FALLBACK_MESSAGE);
    }
    this.logger.warn({ conversationId: context.conversationId }, 'Turno sin respuesta final');
    return safeTurn(FALLBACK_MESSAGE);
  }

  private async runTool(
    toolCall: { id: string; name: string; arguments: unknown },
    context: {
      userId: string;
      conversationId: string;
      signal: AbortSignal;
      emit: (event: ChatStreamEvent) => void;
      state: TurnState;
    },
  ): Promise<AiMessage> {
    const outcome = await this.tools.execute(toolCall.name, toolCall.arguments, context);
    let content = outcome.content;
    if (outcome.isError) {
      context.state.invalidToolArgs++;
      if (context.state.invalidToolArgs > MAX_INVALID_TOOL_ARGS) {
        content = JSON.stringify({
          error: 'La herramienta volvió a fallar. No la reintentes: responde con lo que tienes.',
        });
      }
    }
    context.state.offers.push(...outcome.offers);
    await this.conversations.appendMessage(context.conversationId, {
      role: 'TOOL',
      toolName: toolCall.name,
      content: outcome.content,
      structured: {
        callId: toolCall.id,
        isError: outcome.isError,
        result: outcome.structured,
        ...(outcome.offers.length ? { offers: outcome.offers } : {}),
      },
    });
    return { role: 'tool', toolCallId: toolCall.id, content, isError: outcome.isError };
  }
}

/**
 * Historial para el modelo: solo texto de usuario y asistente (las tools de turnos anteriores
 * no se reenvían; los criterios vigentes y las últimas ofertas ya van en el prompt).
 */
export function toAiMessages(history: readonly HistoryMessage[]): AiMessage[] {
  const messages: AiMessage[] = [];
  for (const message of history) {
    if (message.role === 'USER') {
      messages.push({ role: 'user', content: message.content });
      continue;
    }
    // Un historial debe empezar por el usuario.
    if (!messages.length) continue;
    const turn = AssistantTurnSchema.safeParse(message.structured);
    const highlighted = turn.success ? turn.data.highlightedOfferIds : [];
    const content = highlighted.length
      ? `${message.content}\n[Ofertas destacadas: ${highlighted.join(', ')}]`
      : message.content;
    messages.push({ role: 'assistant', content });
  }
  return messages;
}

function parseTurn(
  response: AiChatResponse,
): { success: true; turn: AssistantTurn } | { success: false; error: string } {
  const candidate = response.structured ?? parseJsonLoose(response.text);
  if (candidate === undefined) return { success: false, error: 'no es JSON' };
  const result = AssistantTurnSchema.safeParse(candidate);
  if (result.success) return { success: true, turn: result.data };
  const error = result.error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.map(String).join('.') || 'raíz'}: ${issue.message}`)
    .join('; ');
  return { success: false, error };
}

/** JSON del modelo, tolerando un bloque ```json alrededor. */
function parseJsonLoose(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/u, '$1');
  if (!trimmed.startsWith('{')) return undefined;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
}

function safeTurn(message: string): AssistantTurn {
  return { message, questions: [], highlightedOfferIds: [], comparisonNotes: [] };
}

function budgetAmounts(criteria: SearchCriteria): number[] {
  return [criteria.budget?.min, criteria.budget?.max].filter(
    (value): value is number => value !== undefined,
  );
}
