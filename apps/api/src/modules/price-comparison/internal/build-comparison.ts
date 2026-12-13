import {
  attributeLabel,
  matchAttributeValue,
  type ComparePreferences,
  type Comparison,
  type ComparisonRow,
  type OfferSummary,
  type OfferTotal,
  type RankedOffer,
  type SearchAttribute,
} from '@asistente-compras/shared';

const AVAILABILITY_ORDER: Record<OfferSummary['availability'], number> = {
  in_stock: 0,
  low_stock: 1,
  unknown: 2,
  out_of_stock: 3,
};

const AVAILABILITY_TEXT: Record<OfferSummary['availability'], string> = {
  in_stock: 'En stock',
  low_stock: 'Pocas unidades',
  unknown: 'Consultar',
  out_of_stock: 'Agotado',
};

const CONDITION_TEXT: Record<OfferSummary['condition'], string> = {
  new: 'Nuevo',
  used: 'Usado',
  refurbished: 'Reacondicionado',
  unknown: 'No informado',
};

export function money(amount: number, currency: string): string {
  return currency === 'PEN' ? `S/ ${amount.toFixed(2)}` : `${currency} ${amount.toFixed(2)}`;
}

/** Envío gratis = 0; costo informado = ese costo; si no, desconocido (no se suma). */
export function offerTotal(offer: OfferSummary): OfferTotal {
  const shippingCost = offer.freeShipping === true ? 0 : offer.shippingCost;
  const total = Math.round((offer.price + (shippingCost ?? 0)) * 100) / 100;
  return {
    offerId: offer.id,
    price: offer.price,
    shippingCost,
    total,
    shippingKnown: shippingCost !== null,
    currency: offer.currency,
  };
}

function criterionText(criterion: SearchAttribute): string {
  const { label, unit } = attributeLabel(criterion.key);
  const value = Array.isArray(criterion.value) ? criterion.value.join(' o ') : criterion.value;
  const op = criterion.op === 'lte' ? 'hasta ' : criterion.op === 'gte' ? 'desde ' : '';
  return `${label} ${op}${String(value)}${unit ? ` ${unit}` : ''}`;
}

interface Candidate {
  offer: OfferSummary;
  total: OfferTotal;
  excluded: boolean;
  matched: number;
  reasons: string[];
}

/** Orden total y estable: con los mismos datos, siempre la misma "mejor opción". */
function compareCandidates(priority: ComparePreferences['priority']) {
  return (a: Candidate, b: Candidate): number => {
    if (a.excluded !== b.excluded) return a.excluded ? 1 : -1;
    const byTotal = a.total.total - b.total.total;
    const byMatch = b.matched - a.matched;
    const first = priority === 'match' ? byMatch : byTotal;
    const second = priority === 'match' ? byTotal : byMatch;
    if (first !== 0) return first;
    if (second !== 0) return second;
    const byStock =
      AVAILABILITY_ORDER[a.offer.availability] - AVAILABILITY_ORDER[b.offer.availability];
    if (byStock !== 0) return byStock;
    if (a.total.shippingKnown !== b.total.shippingKnown) return a.total.shippingKnown ? -1 : 1;
    const byFreshness = Date.parse(b.offer.fetchedAt) - Date.parse(a.offer.fetchedAt);
    if (byFreshness !== 0) return byFreshness;
    return a.offer.id.localeCompare(b.offer.id);
  };
}

/** Por qué la primera gana a la segunda: la primera regla que las separa. */
function decidingReason(
  best: Candidate,
  runnerUp: Candidate | undefined,
  priority: ComparePreferences['priority'],
  wanted: number,
): string {
  if (!runnerUp) return 'Es la única opción que cumple tus filtros.';
  const totalText = (c: Candidate) =>
    `${money(c.total.total, c.total.currency)}${c.total.shippingKnown ? '' : ' sin envío'}`;
  const byTotal =
    best.total.total < runnerUp.total.total
      ? `Precio total más bajo: ${totalText(best)} frente a ${totalText(runnerUp)} en ${runnerUp.offer.storeName}.`
      : null;
  const byMatch =
    wanted > 0 && best.matched > runnerUp.matched
      ? `Cumple más de tus preferencias: ${String(best.matched)} de ${String(wanted)} frente a ${String(runnerUp.matched)}.`
      : null;
  const ordered = priority === 'match' ? [byMatch, byTotal] : [byTotal, byMatch];
  const found = ordered.find((reason) => reason !== null);
  if (found) return found;
  if (best.offer.availability !== runnerUp.offer.availability) {
    return `Mismo precio total, pero tiene mejor disponibilidad (${AVAILABILITY_TEXT[best.offer.availability].toLowerCase()}).`;
  }
  if (best.total.shippingKnown && !runnerUp.total.shippingKnown) {
    return 'Mismo precio, pero su envío está informado y el de la otra no.';
  }
  return 'Empata con la siguiente; se elige la del dato más reciente.';
}

function buildRows(
  offers: readonly OfferSummary[],
  totals: readonly OfferTotal[],
  preferences: ComparePreferences,
): ComparisonRow[] {
  const cell = (offer: OfferSummary, value: string | number | boolean | null) => ({
    offerId: offer.id,
    value,
    storeName: offer.storeName,
    fetchedAt: offer.fetchedAt,
  });
  const row = (
    key: string,
    label: string,
    unit: string | null,
    valueOf: (offer: OfferSummary, index: number) => string | number | boolean | null,
  ): ComparisonRow => {
    const cells = offers.map((offer, index) => cell(offer, valueOf(offer, index)));
    const present = cells.filter((c) => c.value !== null).map((c) => String(c.value));
    return { key, label, unit, differs: new Set(present).size > 1, cells };
  };

  const fixed: ComparisonRow[] = [
    row('store', 'Tienda', null, (offer) => offer.storeName),
    row('price', 'Precio', 'PEN', (offer) => offer.price),
    row('shipping', 'Envío', 'PEN', (_, index) => totals[index]?.shippingCost ?? null),
    row('total', 'Total', 'PEN', (_, index) => totals[index]?.total ?? null),
    row('availability', 'Disponibilidad', null, (offer) => AVAILABILITY_TEXT[offer.availability]),
    row('condition', 'Condición', null, (offer) => CONDITION_TEXT[offer.condition]),
    row('brand', 'Marca', null, (offer) => offer.brand),
  ];

  // Primero los atributos que pidió la persona, después el resto en orden de aparición.
  const keys = new Set(preferences.attributes.map((attribute) => attribute.key));
  for (const offer of offers) for (const key of Object.keys(offer.attributes)) keys.add(key);
  const attributes = [...keys]
    .map((key) => {
      const { label, unit } = attributeLabel(key);
      return row(key, label, unit, (offer) => offer.attributes[key] ?? null);
    })
    .filter((candidate) => candidate.cells.some((c) => c.value !== null));
  return [...fixed, ...attributes];
}

/**
 * Comparación reproducible y explicable sin IA (Fase 8). Reglas, en orden:
 * 1. Se descartan las agotadas, las de otra moneda, las que pasan el presupuesto y las que no
 *    cumplen un atributo obligatorio.
 * 2. Gana el precio total con envío más bajo (o, con prioridad `match`, la que cumple más).
 * 3. Desempates: más preferencias cumplidas / menor total, mejor stock, envío informado, dato
 *    más reciente y, al final, el ID.
 */
export function buildComparison(
  offers: readonly OfferSummary[],
  preferences: ComparePreferences,
  now: Date,
): Comparison {
  const totals = offers.map(offerTotal);
  const wanted = preferences.attributes.length;
  const budgetMax = preferences.budget?.max;
  const budgetMin = preferences.budget?.min;

  const candidates: Candidate[] = offers.map((offer, index) => {
    const total = totals[index] ?? offerTotal(offer);
    const reasons: string[] = [];
    const exclusions: string[] = [];
    const exclude = (reason: string) => {
      exclusions.push(reason);
      reasons.push(reason);
    };
    if (offer.currency !== 'PEN') exclude(`Precio en ${offer.currency}; solo se comparan soles.`);
    if (offer.availability === 'out_of_stock') exclude('Agotada en la tienda.');
    if (budgetMax !== undefined && offer.price > budgetMax) {
      exclude(`Pasa tu presupuesto de ${money(budgetMax, 'PEN')}.`);
    }
    if (budgetMin !== undefined && offer.price < budgetMin) {
      exclude(`Está debajo de tu mínimo de ${money(budgetMin, 'PEN')}.`);
    }

    let matched = 0;
    const unknown: string[] = [];
    for (const criterion of preferences.attributes) {
      const result = matchAttributeValue(offer.attributes[criterion.key], criterion);
      if (result === true) matched++;
      else if (result === null) unknown.push(criterionText(criterion));
      else if (criterion.importance === 'required') {
        exclude(`No cumple: ${criterionText(criterion)}.`);
      }
    }
    if (wanted > 0) {
      reasons.push(`Cumple ${String(matched)} de ${String(wanted)} preferencias.`);
    }
    if (unknown.length) reasons.push(`La tienda no informa: ${unknown.join(', ')}.`);
    if (!total.shippingKnown) reasons.push('Envío no informado: el total puede subir.');
    else if (total.shippingCost === 0) reasons.push('Envío gratis.');
    const excluded = exclusions.length > 0;
    if (budgetMax !== undefined && !excluded && total.shippingKnown && total.total > budgetMax) {
      reasons.push(`Con envío (${money(total.total, 'PEN')}) pasa tu presupuesto.`);
    }
    if (offer.availability === 'low_stock') reasons.push('Quedan pocas unidades.');
    if (offer.isDemo) reasons.push('Oferta de la tienda DEMO: datos de ejemplo.');
    return { offer, total, excluded, matched, reasons };
  });

  const sorted = [...candidates].sort(compareCandidates(preferences.priority));
  const best = sorted[0] && !sorted[0].excluded ? sorted[0] : null;
  if (best) {
    const runnerUp = sorted[1] && !sorted[1].excluded ? sorted[1] : undefined;
    best.reasons.unshift(decidingReason(best, runnerUp, preferences.priority, wanted));
  }

  const ranking: RankedOffer[] = sorted.map((candidate, index) => ({
    offerId: candidate.offer.id,
    position: index + 1,
    excluded: candidate.excluded,
    matched: candidate.matched,
    wanted,
    reasons: candidate.reasons,
  }));

  const rules = [
    'Se descartan las ofertas agotadas, en otra moneda, fuera de tu presupuesto o que no cumplen un requisito obligatorio.',
    preferences.priority === 'match'
      ? 'Gana la que cumple más preferencias; a igualdad, la de menor precio total (precio + envío).'
      : 'Gana la de menor precio total (precio + envío informado); a igualdad, la que cumple más preferencias.',
    'Desempates: mejor disponibilidad, envío informado y dato más reciente.',
  ];

  return {
    offers: [...offers],
    rows: buildRows(offers, totals, preferences),
    totals,
    ranking,
    bestOfferId: best?.offer.id ?? null,
    rules,
    preferences,
    generatedAt: now.toISOString(),
  };
}
