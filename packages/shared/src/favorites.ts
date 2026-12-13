import { z } from 'zod';
import { OfferSummarySchema } from './search';

export const MAX_FAVORITES = 200;

export const FavoriteItemSchema = z.object({
  offer: OfferSummarySchema,
  /** Precio cuando se guardó, para mostrar si bajó o subió. */
  priceAtSave: z.number(),
  /** Precio actual menos precio guardado (negativo = bajó). */
  priceDiff: z.number(),
  savedAt: z.iso.datetime(),
});

export type FavoriteItem = z.infer<typeof FavoriteItemSchema>;
