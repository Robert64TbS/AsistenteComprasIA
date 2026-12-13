import { z } from 'zod';
import { ComparisonSchema } from './comparison';
import {
  OfferSummarySchema,
  SearchCriteriaPatchSchema,
  SearchCriteriaSchema,
  StoreSearchStatusSchema,
} from './search';

/** Salida estructurada de cada turno del asistente (AI_ARCHITECTURE.md §5.3). */

export const MAX_ASSISTANT_QUESTIONS = 2;

export const AssistantQuestionSchema = z.object({
  /** Criterio al que responde la pregunta (`budget`, `width_cm`...). */
  key: z.string().trim().min(1).max(40),
  text: z.string().trim().min(1).max(200),
  /** Opciones para mostrar como chips. */
  options: z.array(z.string().trim().min(1).max(60)).max(6).optional(),
});

export const AssistantTurnSchema = z.object({
  message: z.string().trim().min(1).max(1200),
  questions: z.array(AssistantQuestionSchema).max(MAX_ASSISTANT_QUESTIONS).default([]),
  criteriaUpdate: SearchCriteriaPatchSchema.optional(),
  /** Ofertas que el asistente recomienda mirar. Solo IDs devueltos por las tools. */
  highlightedOfferIds: z.array(z.uuid()).max(6).default([]),
  comparisonNotes: z
    .array(z.object({ offerId: z.uuid(), note: z.string().trim().min(1).max(200) }))
    .max(6)
    .default([]),
});

export type AssistantQuestion = z.infer<typeof AssistantQuestionSchema>;
export type AssistantTurn = z.infer<typeof AssistantTurnSchema>;

// ---------------------------------------------------------------------------------------------
// Conversaciones

export const MAX_USER_MESSAGE_LENGTH = 2000;

export const SendMessageRequestSchema = z.object({
  content: z.string().trim().min(1).max(MAX_USER_MESSAGE_LENGTH),
});

export const CreateConversationRequestSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
});

/** Edición de filtros desde la UI (chips): no gasta IA. */
export const UpdateCriteriaRequestSchema = SearchCriteriaPatchSchema;

export const ConversationMessageSchema = z.object({
  id: z.uuid(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  /** Solo en mensajes del asistente: el turno ya revisado por el `GroundingGuard`. */
  turn: AssistantTurnSchema.nullable(),
  createdAt: z.iso.datetime(),
});

export const ConversationStatusSchema = z.enum(['active', 'archived']);

export const ConversationSummarySchema = z.object({
  id: z.uuid(),
  title: z.string().nullable(),
  status: ConversationStatusSchema,
  criteria: SearchCriteriaSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const ConversationDetailSchema = ConversationSummarySchema.extend({
  messages: z.array(ConversationMessageSchema),
  /** Ofertas citadas en la conversación, para pintar las tarjetas al recargar. */
  offers: z.array(OfferSummarySchema),
});

export type SendMessageRequest = z.infer<typeof SendMessageRequestSchema>;
export type CreateConversationRequest = z.infer<typeof CreateConversationRequestSchema>;
export type ConversationMessage = z.infer<typeof ConversationMessageSchema>;
export type ConversationSummary = z.infer<typeof ConversationSummarySchema>;
export type ConversationDetail = z.infer<typeof ConversationDetailSchema>;

// ---------------------------------------------------------------------------------------------
// Eventos SSE de `POST /conversations/:id/messages`

export const ChatStreamEventSchema = z.discriminatedUnion('type', [
  /** El mensaje del usuario quedó guardado. */
  z.object({ type: z.literal('accepted'), message: ConversationMessageSchema }),
  /** Qué está haciendo el asistente, para el indicador de la UI. */
  z.object({ type: z.literal('status'), stage: z.enum(['thinking', 'searching']) }),
  z.object({ type: z.literal('criteria'), criteria: SearchCriteriaSchema }),
  z.object({
    type: z.literal('results'),
    searchId: z.uuid().nullable(),
    offers: z.array(OfferSummarySchema),
    total: z.number().int().nonnegative(),
    storeStatuses: z.array(StoreSearchStatusSchema),
  }),
  /** Comparación calculada por `compare_offers` (Fase 8), para pintar la tabla. */
  z.object({ type: z.literal('comparison'), comparison: ComparisonSchema }),
  /** Respuesta final del asistente (ya guardada). */
  z.object({ type: z.literal('turn'), message: ConversationMessageSchema }),
  z.object({ type: z.literal('error'), code: z.string(), message: z.string() }),
  z.object({ type: z.literal('done') }),
]);

export type ChatStreamEvent = z.infer<typeof ChatStreamEventSchema>;
