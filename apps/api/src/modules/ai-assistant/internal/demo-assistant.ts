import {
  SearchCriteriaSchema,
  type AssistantTurn,
  type SearchAttribute,
  type SearchCriteria,
  type SearchCriteriaPatch,
} from '@asistente-compras/shared';
import type { AiChatRequest, AiMessage, FakeAiHandler, FakeAiReply } from '../../ai-providers';
import { detectProfile, foldText, profileFor, type CategoryProfile } from '../category-profiles';
import { extractAmounts, parseAmount } from './amounts';
import { CRITERIA_MARKER, LAST_OFFERS_MARKER } from './prompt-builder';

/**
 * Asistente de reglas para `AI_PROVIDER=fake` (modo demo, D2): sin claves de IA el chat igual
 * pregunta, actualiza criterios y busca. Usa las mismas tools y pasa por el mismo orquestador
 * y `GroundingGuard` que un modelo real. No pretende entender lenguaje natural: reconoce
 * categorías por palabras clave, presupuestos, medidas y las opciones de cada perfil.
 */
export function createDemoAssistant(): FakeAiHandler {
  return (request) => {
    const messages = request.messages;
    const lastUser = findLastIndex(
      messages,
      (m) => m.role === 'user' && !m.content.startsWith('Tu respuesta no cumple'),
    );
    const userText = lastUser >= 0 ? (messages[lastUser]?.content ?? '') : '';
    const results = toolResultsAfter(messages, lastUser);
    const criteria = criteriaFromSystem(request);

    // "Compáralas": compara las 3 más baratas de la última búsqueda con el comparador real.
    const compared = results.find((r) => r.name === 'compare_offers');
    if (compared) return comparisonReply(compared);
    if (/\bcompar/u.test(foldText(userText))) {
      const cheapest = lastOffersFromSystem(request)
        .sort((a, b) => a.price - b.price)
        .slice(0, 3);
      if (cheapest.length >= 2) {
        return callTool('compare_offers', { offerIds: cheapest.map((offer) => offer.id) });
      }
      return final({ message: 'Primero busquemos algo y luego comparo las mejores opciones.' });
    }

    const update = results.find((r) => r.name === 'update_criteria');
    if (!update) {
      return callTool('update_criteria', extractPatch(userText, criteria));
    }
    if (update.isError) {
      return final({
        message: 'No terminé de entenderte. ¿Me dices qué producto buscas y cuánto quieres gastar?',
      });
    }
    const updated = update.data as UpdateResult;

    const search = results.find((r) => r.name === 'search_products');
    if (!search) {
      if (updated.canSearch) {
        const sort = /\bbarat|economic/u.test(foldText(userText)) ? 'price_asc' : undefined;
        return callTool('search_products', sort ? { sort } : {});
      }
      const questions = updated.missing.slice(0, 2).map((criterion) => ({
        key: criterion.key,
        text: criterion.question,
        ...(criterion.options ? { options: criterion.options } : {}),
      }));
      const name = profileFor(updated.criteria.categorySlug).name.toLowerCase();
      return final({
        message: updated.criteria.text
          ? `Perfecto, busquemos ${updated.criteria.categorySlug ? name : updated.criteria.text}. Antes, ${questions.length > 1 ? 'un par de datos' : 'un dato'} para no mostrarte cosas que no te sirven.`
          : 'Cuéntame qué producto buscas y te ayudo a compararlo entre tiendas.',
        questions,
      });
    }
    if (search.isError) {
      return final({ message: 'Necesito saber qué producto buscas. ¿Qué te gustaría comprar?' });
    }

    const found = search.data as SearchResult;
    if (!found.offers.length) {
      return final({
        message:
          'No encontré ofertas con esos criterios en las tiendas conectadas. Podemos subir el presupuesto o quitar alguna preferencia.',
        questions: [
          { key: 'budget', text: '¿Quieres que suba el presupuesto?' },
          ...updated.missing.slice(0, 1).map((c) => ({ key: c.key, text: c.question })),
        ].slice(0, 2),
      });
    }
    const cheapest = [...found.offers].sort((a, b) => a.price - b.price).slice(0, 3);
    const first = cheapest[0];
    const demoNote = found.offers.some((offer) => offer.demo)
      ? ' Son datos de la tienda DEMO.'
      : '';
    const next = updated.missing.slice(0, 1);
    return final({
      message: `Encontré ${found.total} ${found.total === 1 ? 'opción' : 'opciones'}. Te destaco las más baratas: la primera cuesta S/ ${first?.price.toFixed(2) ?? ''} en ${first?.store ?? ''}.${demoNote}`,
      highlightedOfferIds: cheapest.map((offer) => offer.offerId),
      questions: next.map((criterion) => ({
        key: criterion.key,
        text: `Si quieres afinar: ${lowerFirst(criterion.question)}`,
        ...(criterion.options ? { options: criterion.options } : {}),
      })),
    });
  };
}

interface UpdateResult {
  criteria: SearchCriteria;
  missing: { key: string; question: string; options?: string[] }[];
  canSearch: boolean;
}

interface SearchResult {
  total: number;
  offers: { offerId: string; price: number; store: string; demo?: boolean }[];
}

interface CompareResult {
  bestOfferId: string | null;
  ranking: {
    offerId: string;
    store?: string;
    total?: number;
    excluded: boolean;
    reasons: string[];
  }[];
}

function comparisonReply(result: { isError: boolean; data: unknown }): FakeAiReply {
  if (result.isError) {
    return final({ message: 'No pude comparar esas ofertas. Probemos con una búsqueda nueva.' });
  }
  const data = result.data as CompareResult;
  const best = data.ranking.find((entry) => entry.offerId === data.bestOfferId);
  if (!best) {
    return final({
      message:
        'Ninguna de esas ofertas cumple tus filtros (stock, presupuesto o requisitos). ¿Quieres que ajustemos algo?',
    });
  }
  return final({
    message: `Según las reglas del comparador, la mejor es la de ${best.store ?? 'la primera tienda'}: ${best.reasons[0] ?? ''}`,
    highlightedOfferIds: data.ranking.filter((entry) => !entry.excluded).map((e) => e.offerId),
    comparisonNotes: data.ranking
      .filter((entry) => entry.reasons.length)
      .map((entry) => ({
        offerId: entry.offerId,
        note: entry.reasons.slice(0, 2).join(' ').slice(0, 200),
      })),
  });
}

/** Ofertas que el prompt lista bajo `LAST_OFFERS_MARKER` (`- id | título | S/ precio | tienda`). */
function lastOffersFromSystem(request: AiChatRequest): { id: string; price: number }[] {
  const lines = request.system.split('\n');
  const start = lines.indexOf(LAST_OFFERS_MARKER);
  if (start < 0) return [];
  const offers: { id: string; price: number }[] = [];
  for (const line of lines.slice(start + 1)) {
    const match = /^- ([0-9a-f-]{36}) \|.*\| S\/ (\d+(?:\.\d+)?) \|[^|]*$/u.exec(line);
    if (!match) break;
    offers.push({ id: match[1] ?? '', price: Number(match[2]) });
  }
  return offers;
}

let callCounter = 0;

function callTool(name: string, args: unknown): FakeAiReply {
  callCounter = (callCounter + 1) % 1_000_000;
  return { toolCalls: [{ id: `demo_${String(callCounter)}`, name, arguments: args }] };
}

function final(turn: Partial<AssistantTurn> & { message: string }): FakeAiReply {
  return {
    structured: {
      questions: [],
      highlightedOfferIds: [],
      comparisonNotes: [],
      ...turn,
    },
  };
}

function lowerFirst(text: string): string {
  return text.charAt(0) === '¿'
    ? `¿${text.charAt(1).toLowerCase()}${text.slice(2)}`
    : `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}

function findLastIndex<T>(items: readonly T[], predicate: (item: T) => boolean): number {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item !== undefined && predicate(item)) return i;
  }
  return -1;
}

/** Resultados de tools posteriores al último mensaje del usuario, con el nombre de la tool. */
function toolResultsAfter(
  messages: readonly AiMessage[],
  from: number,
): { name: string; isError: boolean; data: unknown }[] {
  const names = new Map<string, string>();
  const results: { name: string; isError: boolean; data: unknown }[] = [];
  for (const message of messages.slice(from + 1)) {
    if (message.role === 'assistant') {
      for (const call of message.toolCalls ?? []) names.set(call.id, call.name);
    } else if (message.role === 'tool') {
      let data: unknown;
      try {
        data = JSON.parse(message.content) as unknown;
      } catch {
        data = undefined;
      }
      results.push({
        name: names.get(message.toolCallId) ?? 'desconocida',
        isError: message.isError === true,
        data,
      });
    }
  }
  // La más reciente primero (si una tool se llamó dos veces, vale la última).
  return results.reverse();
}

function criteriaFromSystem(request: AiChatRequest): SearchCriteria {
  const line = request.system.split('\n').find((l) => l.startsWith(CRITERIA_MARKER));
  if (!line) return {};
  try {
    const parsed = SearchCriteriaSchema.safeParse(JSON.parse(line.slice(CRITERIA_MARKER.length)));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

const FILLER_WORDS =
  /\b(hola|quiero|quisiera|busco|necesito|estoy buscando|me gustaria|comprar|un|una|unos|unas|por favor|para mi casa)\b/gu;

/** Lo que el modo demo entiende de un mensaje. Exportada para tests. */
export function extractPatch(text: string, current: SearchCriteria): SearchCriteriaPatch {
  const folded = foldText(text);
  const patch: SearchCriteriaPatch = {};
  const attributes: SearchAttribute[] = [];

  const detected = detectProfile(text);
  if (detected && detected.slug !== current.categorySlug) {
    patch.categorySlug = detected.slug ?? undefined;
    patch.text = detected.searchTerm;
  } else if (!detected && !current.text) {
    const guess = folded
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(FILLER_WORDS, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (guess.length >= 3 && !/^\d/.test(guess)) patch.text = guess.slice(0, 60);
  }
  const profile: CategoryProfile = detected ?? profileFor(current.categorySlug);

  const budget = extractBudget(folded, current);
  if (budget) patch.budget = { ...budget, currency: 'PEN' };

  const hasCriterion = (key: string) => profile.criteria.some((c) => c.key === key);
  const width = /(\d+(?:[.,]\d+)?)\s*(cm|centimetros|m|mts|metros?)\b/u.exec(folded);
  if (width && hasCriterion('width_cm')) {
    const value = parseAmount(width[1] ?? '') ?? 0;
    const cm = (width[2] ?? '').startsWith('c') ? value : Math.round(value * 100);
    if (cm > 0) attributes.push({ key: 'width_cm', op: 'lte', value: cm, importance: 'required' });
  }
  const ram = /(\d{1,2})\s*gb\s*(?:de\s*)?ram|ram\s*(?:de\s*)?(\d{1,2})/u.exec(folded);
  if (ram && hasCriterion('ram_gb')) {
    attributes.push({
      key: 'ram_gb',
      op: 'gte',
      value: Number(ram[1] ?? ram[2]),
      importance: 'required',
    });
  }
  const liters = /(\d{2,4})\s*(l|lts|litros)\b/u.exec(folded);
  if (liters && hasCriterion('capacity_l')) {
    attributes.push({
      key: 'capacity_l',
      op: 'gte',
      value: Number(liters[1]),
      importance: 'preferred',
    });
  }
  const inches = /(\d{2}(?:[.,]\d)?)\s*(pulgadas|")/u.exec(folded);
  if (inches && hasCriterion('screen_in')) {
    attributes.push({
      key: 'screen_in',
      op: 'eq',
      value: parseAmount(inches[1] ?? '') ?? 0,
      importance: 'preferred',
    });
  }

  for (const criterion of profile.criteria) {
    const option = criterion.options?.find(
      (candidate) => candidate.length >= 4 && folded.includes(foldText(candidate)),
    );
    if (option && !attributes.some((a) => a.key === criterion.key)) {
      attributes.push({ key: criterion.key, op: 'eq', value: option, importance: 'preferred' });
    }
  }
  if (attributes.length) patch.attributes = attributes;

  const removed = profile.criteria
    .filter((c) =>
      new RegExp(`no me importa (el |la |los |las )?${foldText(c.label)}`, 'u').test(folded),
    )
    .map((c) => c.key);
  if (removed.length) patch.removeAttributes = removed;

  return patch;
}

function extractBudget(
  folded: string,
  current: SearchCriteria,
): { min?: number; max?: number } | null {
  const range = /entre\s*(?:s\/\.?\s*)?(\d[\d.,]*)\s*y\s*(?:s\/\.?\s*)?(\d[\d.,]*)/u.exec(folded);
  if (range) {
    const min = parseAmount(range[1] ?? '');
    const max = parseAmount(range[2] ?? '');
    if (min !== null && max !== null && min <= max && max > 0) return { min, max };
  }
  const capped =
    /(?:hasta|maximo|max\.?|no mas de|menos de|presupuesto(?: de)?(?: unos)?)\s*(?:s\/\.?\s*)?(\d[\d.,]*)/u.exec(
      folded,
    );
  const value = capped ? parseAmount(capped[1] ?? '') : (extractAmounts(folded)[0] ?? null);
  if (value !== null && value > 0) return { max: value };
  // Respuesta suelta ("800") cuando lo que faltaba era el presupuesto.
  const bare = /^\s*(\d[\d.,]*)\s*$/u.exec(folded);
  if (bare && current.budget?.max === undefined) {
    const amount = parseAmount(bare[1] ?? '');
    if (amount !== null && amount >= 10) return { max: amount };
  }
  return null;
}
