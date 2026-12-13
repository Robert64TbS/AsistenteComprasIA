import {
  foldText,
  searchTokens,
  type NormalizedOffer,
  type ProductSearchQuery,
} from '@asistente-compras/shared';
import { attributeMatches } from './offer-filter';

export interface RankedOffer {
  offer: NormalizedOffer;
  /** 0 a 1, con 4 decimales (`SearchResult.score`). */
  score: number;
}

/** Pesos del puntaje de relevancia. Suman 1. */
export const RANKING_WEIGHTS = {
  text: 0.5,
  preferences: 0.25,
  availability: 0.1,
  price: 0.15,
} as const;

const AVAILABILITY_SCORE: Record<NormalizedOffer['availability'], number> = {
  in_stock: 1,
  low_stock: 0.7,
  unknown: 0.4,
  out_of_stock: 0,
};

/** Fracción de palabras de la búsqueda que aparecen en título, marca o modelo. */
function textScore(offer: NormalizedOffer, tokens: string[]): number {
  if (tokens.length === 0) return 0;
  const words = new Set(
    foldText([offer.title, offer.brand ?? '', offer.model ?? ''].join(' ')).split(' '),
  );
  const hits = tokens.filter(
    (token) =>
      words.has(token) || (token.length >= 4 && [...words].some((word) => word.startsWith(token))),
  );
  return hits.length / tokens.length;
}

/**
 * Atributos del usuario: cumplir suma, no informar un obligatorio resta. Sin atributos pedidos
 * el puntaje es neutro (0.5) para no premiar ni castigar.
 */
function preferenceScore(offer: NormalizedOffer, query: ProductSearchQuery): number {
  if (query.attributes.length === 0) return 0.5;
  let total = 0;
  for (const attribute of query.attributes) {
    const match = attributeMatches(offer, attribute);
    if (match === true) total += 1;
    else if (match === null) total += attribute.importance === 'required' ? 0 : 0.4;
  }
  return total / query.attributes.length;
}

/**
 * Ordena las ofertas. El puntaje es reproducible (sin IA): texto, preferencias,
 * disponibilidad y precio relativo (la más barata del conjunto suma más). Empates: precio y
 * luego tienda + ID, para que el orden no cambie entre llamadas.
 */
export function rankOffers(offers: NormalizedOffer[], query: ProductSearchQuery): RankedOffer[] {
  const tokens = searchTokens(query.text);
  const prices = offers.map((offer) => offer.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const ranked = offers.map((offer) => {
    const priceScore = max === min ? 1 : 1 - (offer.price - min) / (max - min);
    const score =
      RANKING_WEIGHTS.text * textScore(offer, tokens) +
      RANKING_WEIGHTS.preferences * preferenceScore(offer, query) +
      RANKING_WEIGHTS.availability * AVAILABILITY_SCORE[offer.availability] +
      RANKING_WEIGHTS.price * priceScore;
    return { offer, score: Math.round(score * 10_000) / 10_000 };
  });
  const tieBreak = (a: RankedOffer, b: RankedOffer) =>
    a.offer.price - b.offer.price ||
    `${a.offer.storeCode}:${a.offer.externalId}`.localeCompare(
      `${b.offer.storeCode}:${b.offer.externalId}`,
    );
  const comparators: Record<
    ProductSearchQuery['sort'],
    (a: RankedOffer, b: RankedOffer) => number
  > = {
    relevance: (a, b) => b.score - a.score || tieBreak(a, b),
    price_asc: (a, b) => a.offer.price - b.offer.price || b.score - a.score || tieBreak(a, b),
    price_desc: (a, b) => b.offer.price - a.offer.price || b.score - a.score || tieBreak(a, b),
  };
  return ranked.sort(comparators[query.sort]);
}

/** Quita duplicados exactos (misma tienda e ID externo, p. ej. si un conector repite). */
export function dedupeOffers(offers: NormalizedOffer[]): NormalizedOffer[] {
  const seen = new Set<string>();
  return offers.filter((offer) => {
    const key = `${offer.storeCode}:${offer.externalId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Deja una sola oferta por tienda y variante (la mejor ubicada). Evita que cinco vendedores de
 * ML del mismo producto de catálogo llenen la página; dos colores son variantes distintas y se
 * mantienen. Sin variante, se agrupa por producto de catálogo de la tienda; si tampoco hay, no
 * se agrupa.
 */
export function collapseSameVariant<T extends { offer: NormalizedOffer; variantId: string | null }>(
  items: T[],
): T[] {
  const seen = new Set<string>();
  return items.filter(({ offer, variantId }) => {
    const group =
      variantId ?? (offer.externalProductId ? `catalog:${offer.externalProductId}` : null);
    if (group === null) return true;
    const key = `${offer.storeCode}|${group}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
