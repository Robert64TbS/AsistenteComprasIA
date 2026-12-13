import {
  foldText,
  type NormalizedOffer,
  type ProductSearchQuery,
  type SearchAttribute,
} from '@asistente-compras/shared';

/** `true`/`false` si el valor de la oferta cumple el criterio; `null` si la oferta no lo informa. */
export function attributeMatches(
  offer: NormalizedOffer,
  criterion: SearchAttribute,
): boolean | null {
  const attribute = offer.attributes.find((candidate) => candidate.key === criterion.key);
  if (!attribute) return null;
  const { value, op } = criterion;
  if (typeof value === 'number' || ((op === 'lte' || op === 'gte') && !Array.isArray(value))) {
    const target = typeof value === 'number' ? value : Number(value);
    const actual = attribute.valueNumber ?? Number(attribute.valueText);
    if (!Number.isFinite(actual) || !Number.isFinite(target)) return null;
    if (op === 'lte') return actual <= target;
    if (op === 'gte') return actual >= target;
    return actual === target;
  }
  const actual = foldText(attribute.valueText ?? String(attribute.valueNumber));
  const wanted = (Array.isArray(value) ? value : [value]).map(foldText);
  // "melamina" coincide con "melamina blanca"; "si" con "sí".
  return wanted.some((item) => actual === item || actual.split(' ').includes(item));
}

export interface FilterResult {
  kept: NormalizedOffer[];
  /** Cuántas se descartaron, por motivo (para logs y métricas). */
  discarded: Record<string, number>;
}

/**
 * Filtros duros de la búsqueda. Una oferta que no informa un atributo obligatorio NO se
 * descarta (la mayoría de los vendedores no cargan todos los atributos): el ranking la baja.
 */
export function filterOffers(offers: NormalizedOffer[], query: ProductSearchQuery): FilterResult {
  const discarded: Record<string, number> = {};
  const discard = (reason: string) => {
    discarded[reason] = (discarded[reason] ?? 0) + 1;
    return false;
  };
  const required = query.attributes.filter((attribute) => attribute.importance === 'required');
  const kept = offers.filter((offer) => {
    // Sin conversión de moneda en el MVP: solo PEN.
    if (offer.currency !== 'PEN') return discard('currency');
    if (offer.availability === 'out_of_stock') return discard('out_of_stock');
    if (
      query.condition === 'new' &&
      (offer.condition === 'used' || offer.condition === 'refurbished')
    )
      return discard('condition');
    if (query.condition === 'used' && offer.condition === 'new') return discard('condition');
    if (query.budget?.max !== undefined && offer.price > query.budget.max) return discard('budget');
    if (query.budget?.min !== undefined && offer.price < query.budget.min) return discard('budget');
    if (
      query.categorySlug &&
      offer.categorySlug &&
      !offer.categorySlug.startsWith(query.categorySlug)
    )
      return discard('category');
    if (required.some((attribute) => attributeMatches(offer, attribute) === false))
      return discard('attribute');
    return true;
  });
  return { kept, discarded };
}
