import { z } from 'zod';
import { AvailabilitySchema, OfferSummarySchema } from './search';

// ───────────── Historial de precios (Fase 11) ─────────────

export const PRICE_HISTORY_DAYS = [30, 90, 365] as const;

export const PriceHistoryQuerySchema = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((value) => (PRICE_HISTORY_DAYS as readonly number[]).includes(value), {
      error: 'days debe ser 30, 90 o 365',
    })
    .default(90),
});

export const PricePointSchema = z.object({
  at: z.iso.datetime(),
  price: z.number(),
  originalPrice: z.number().nullable(),
  availability: AvailabilitySchema,
});

export const PriceHistorySchema = z.object({
  offerId: z.uuid(),
  currency: z.string().length(3),
  days: z.number().int(),
  /** Cambios registrados en el periodo (solo cuando cambió precio o stock), del más antiguo al más nuevo. */
  points: z.array(PricePointSchema),
  stats: z.object({
    current: z.number(),
    min: z.number(),
    max: z.number(),
    /** El precio actual es el más bajo del periodo (con al menos dos registros). */
    isLowest: z.boolean(),
  }),
});

export type PricePoint = z.infer<typeof PricePointSchema>;
export type PriceHistory = z.infer<typeof PriceHistorySchema>;

// ───────────── Alertas de precio ─────────────

export const MAX_PRICE_ALERTS = 50;

export const PriceAlertInputSchema = z.object({
  targetPrice: z.number().positive().max(1_000_000),
});

export const PriceAlertSchema = z.object({
  offer: OfferSummarySchema,
  targetPrice: z.number(),
  priceAtSet: z.number(),
  active: z.boolean(),
  triggeredAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

export type PriceAlertInput = z.infer<typeof PriceAlertInputSchema>;
export type PriceAlert = z.infer<typeof PriceAlertSchema>;

// ───────────── Notificaciones ─────────────

export const NotificationSchema = z.object({
  id: z.uuid(),
  type: z.enum(['price_alert']),
  title: z.string(),
  body: z.string(),
  offerId: z.uuid().nullable(),
  read: z.boolean(),
  createdAt: z.iso.datetime(),
});

export const NotificationListSchema = z.object({
  items: z.array(NotificationSchema),
  unread: z.number().int().nonnegative(),
});

export type AppNotification = z.infer<typeof NotificationSchema>;
export type NotificationList = z.infer<typeof NotificationListSchema>;

// ───────────── Recomendaciones ─────────────

export const RecommendationSchema = z.object({
  offer: OfferSummarySchema,
  /** Por qué se recomienda, en palabras para el usuario. Lo arma el servidor, no la IA. */
  reason: z.string(),
  /** Oferta favorita que originó la recomendación. */
  basedOnOfferId: z.uuid(),
});

export type Recommendation = z.infer<typeof RecommendationSchema>;

// ───────────── Matching asistido por IA (admin) ─────────────

export const MatchSuggestionStatusSchema = z.enum(['pending', 'approved', 'rejected']);

export const MatchSuggestionQuerySchema = z.object({
  status: MatchSuggestionStatusSchema.default('pending'),
});

export const MatchSuggestionProductSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  brand: z.string().nullable(),
  model: z.string().nullable(),
  category: z.string().nullable(),
});

export const MatchSuggestionSchema = z.object({
  id: z.uuid(),
  from: MatchSuggestionProductSchema,
  to: MatchSuggestionProductSchema,
  verdict: z.enum(['same', 'equivalent']),
  confidence: z.number().min(0).max(1),
  reason: z.string(),
  status: MatchSuggestionStatusSchema,
  createdAt: z.iso.datetime(),
});

export const GenerateSuggestionsResultSchema = z.object({
  examined: z.number().int(),
  created: z.number().int(),
  discarded: z.number().int(),
});

export type MatchSuggestion = z.infer<typeof MatchSuggestionSchema>;
export type GenerateSuggestionsResult = z.infer<typeof GenerateSuggestionsResultSchema>;
