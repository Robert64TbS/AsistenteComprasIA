import type { AssistantTurn, OfferSummary } from '@asistente-compras/shared';
import { amountKey, extractAmounts } from './amounts';

export interface GroundingContext {
  /** Ofertas que las tools devolvieron en esta conversación. */
  offers: readonly OfferSummary[];
  /** Importes que dio el propio usuario (su presupuesto): citarlos no es inventar. */
  userAmounts: readonly number[];
}

export interface GroundingResult {
  turn: AssistantTurn;
  /** Qué se quitó y por qué, para el log. */
  warnings: string[];
}

const URL_PATTERN = /\bhttps?:\/\/[^\s)>\]"']+|\bwww\.[^\s)>\]"']+/giu;
const TRAILING_PUNCTUATION = /[.,;:!?…]+$/u;
const SENTENCE_SPLIT = /(?<=[.!?…])\s+/u;

const EMPTY_WITH_OFFERS = 'Te muestro las opciones que encontré.';
const EMPTY_WITHOUT_OFFERS =
  'No tengo datos verificados para responder eso. Si me das más detalles, busco en las tiendas.';

/**
 * Última barrera contra datos inventados (AI_ARCHITECTURE.md §7.3), en código y no en el prompt:
 * - Quita `offerId` que no vinieron de una tool en esta conversación.
 * - Quita las frases con importes que no sean un precio, precio original, envío, total
 *   (precio + envío) o diferencia de precios de ofertas conocidas, o un importe que dio el
 *   propio usuario (p. ej. su presupuesto: repetirlo no es inventar).
 * - Quita las frases con URLs que no sean de una oferta conocida.
 */
export class GroundingGuard {
  apply(turn: AssistantTurn, context: GroundingContext): GroundingResult {
    const warnings: string[] = [];
    const offerIds = new Set(context.offers.map((offer) => offer.id));
    const allowedAmounts = buildAllowedAmounts(context);
    const allowedUrls = new Set(context.offers.map((offer) => normalizeUrl(offer.url)));

    const highlightedOfferIds = turn.highlightedOfferIds.filter((id) => {
      if (offerIds.has(id)) return true;
      warnings.push(`offerId desconocido descartado: ${id}`);
      return false;
    });

    const comparisonNotes = turn.comparisonNotes.flatMap((note) => {
      if (!offerIds.has(note.offerId)) {
        warnings.push(`nota sobre offerId desconocido descartada: ${note.offerId}`);
        return [];
      }
      const text = this.cleanText(note.note, allowedAmounts, allowedUrls, warnings);
      return text ? [{ ...note, note: text }] : [];
    });

    const message =
      this.cleanText(turn.message, allowedAmounts, allowedUrls, warnings) ||
      (highlightedOfferIds.length ? EMPTY_WITH_OFFERS : EMPTY_WITHOUT_OFFERS);

    const questions = turn.questions.flatMap((question) => {
      const text = this.cleanText(question.text, allowedAmounts, allowedUrls, warnings);
      return text ? [{ ...question, text }] : [];
    });

    return {
      turn: { ...turn, message, questions, highlightedOfferIds, comparisonNotes },
      warnings,
    };
  }

  /** Quita frase a frase lo que no se puede verificar. Conserva los saltos de línea. */
  private cleanText(
    text: string,
    allowedAmounts: ReadonlySet<string>,
    allowedUrls: ReadonlySet<string>,
    warnings: string[],
  ): string {
    return text
      .split('\n')
      .map((line) =>
        line
          .split(SENTENCE_SPLIT)
          .filter((sentence) => {
            const badAmount = extractAmounts(sentence).find(
              (amount) => !allowedAmounts.has(amountKey(amount)),
            );
            if (badAmount !== undefined) {
              warnings.push(`importe no verificado (${amountKey(badAmount)}): "${sentence}"`);
              return false;
            }
            const badUrl = [...sentence.matchAll(URL_PATTERN)]
              .map((match) => match[0])
              .find((url) => !allowedUrls.has(normalizeUrl(url)));
            if (badUrl !== undefined) {
              warnings.push(`URL no verificada: ${badUrl}`);
              return false;
            }
            return true;
          })
          .join(' ')
          .trim(),
      )
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
}

function buildAllowedAmounts(context: GroundingContext): Set<string> {
  const allowed = new Set(context.userAmounts.map(amountKey));
  const prices: number[] = [];
  for (const offer of context.offers) {
    prices.push(offer.price);
    allowed.add(amountKey(offer.price));
    if (offer.originalPrice !== null) {
      allowed.add(amountKey(offer.originalPrice));
      // "Ahorras S/ 200": diferencia con el precio de lista.
      allowed.add(amountKey(offer.originalPrice - offer.price));
    }
    if (offer.shippingCost !== null) {
      allowed.add(amountKey(offer.shippingCost));
      allowed.add(amountKey(offer.price + offer.shippingCost));
    }
  }
  // "Es S/ 50 más barata que la otra": diferencias entre precios conocidos.
  for (let i = 0; i < prices.length; i++) {
    for (let j = i + 1; j < prices.length; j++) {
      allowed.add(amountKey(Math.abs((prices[i] ?? 0) - (prices[j] ?? 0))));
    }
  }
  return allowed;
}

function normalizeUrl(url: string): string {
  const trimmed = url.replace(TRAILING_PUNCTUATION, '');
  return trimmed.startsWith('www.') ? `https://${trimmed}` : trimmed;
}
