/** Evento al cambiar precio o disponibilidad de una oferta ya guardada (alertas, Fase 11). */
export const OFFER_UPDATED_EVENT = 'offer.updated';

export interface OfferUpdatedEvent {
  offerId: string;
  previousPrice: number;
  price: number;
  previousAvailability: string;
  availability: string;
  currency: string;
}
