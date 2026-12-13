import { Injectable } from '@nestjs/common';
import {
  ComparePreferencesSchema,
  criteriaToQuery,
  MAX_COMPARE_OFFERS,
  MIN_COMPARE_OFFERS,
  SearchCriteriaPatchSchema,
  SearchSortSchema,
  type ChatStreamEvent,
  type OfferSummary,
  type SearchCriteria,
} from '@asistente-compras/shared';
import { z } from 'zod';
import type { Prisma } from '../../../infrastructure/prisma/generated/client';
import { ConversationsService } from '../../conversations/conversations.service';
import { PriceComparisonService } from '../../price-comparison/price-comparison.service';
import { ProductSearchService } from '../../product-search/product-search.service';
import { DomainError } from '../../../common/errors/domain-error';
import { toProviderJsonSchema, type AiToolDefinition } from '../../ai-providers';
import { canSearch, missingCriteria, profileFor } from '../category-profiles';

/** Resultados por búsqueda del chat: los mismos que ve el modelo y que pinta la UI. */
export const CHAT_SEARCH_PAGE_SIZE = 12;

const SearchProductsArgsSchema = z.object({
  page: z.number().int().min(1).max(10).optional(),
  sort: SearchSortSchema.optional(),
});

const CompareOffersArgsSchema = z.object({
  offerIds: z.array(z.uuid()).min(MIN_COMPARE_OFFERS).max(MAX_COMPARE_OFFERS),
  priority: ComparePreferencesSchema.shape.priority.optional(),
});

export const TOOL_DEFINITIONS: readonly AiToolDefinition[] = [
  {
    name: 'update_criteria',
    description:
      'Actualiza los criterios de búsqueda de la conversación con lo que dijo la persona. Los atributos se reemplazan por clave; removeAttributes y clear quitan preferencias. Devuelve los criterios resultantes, qué falta preguntar y si ya se puede buscar.',
    parameters: toProviderJsonSchema(SearchCriteriaPatchSchema),
  },
  {
    name: 'search_products',
    description:
      'Busca ofertas en las tiendas con los criterios actuales de la conversación (llama antes a update_criteria si cambiaron). Devuelve ofertas reales con offerId, título, precio, tienda y disponibilidad.',
    parameters: toProviderJsonSchema(SearchProductsArgsSchema),
  },
  {
    name: 'compare_offers',
    description:
      'Compara de 2 a 4 ofertas devueltas por search_products usando el presupuesto y las preferencias de la conversación. Devuelve el precio total con envío, las diferencias de atributos y la mejor opción con sus razones, todo calculado por código. priority: "total" (por defecto, gana el menor precio total) o "match" (gana la que cumple más preferencias).',
    parameters: toProviderJsonSchema(CompareOffersArgsSchema),
  },
];

export interface ToolContext {
  userId: string;
  conversationId: string;
  signal: AbortSignal;
  emit: (event: ChatStreamEvent) => void;
}

export interface ToolOutcome {
  /** Lo que ve el modelo: JSON compacto. */
  content: string;
  isError: boolean;
  /** Lo que se guarda en `Message.structured` (incluye las ofertas completas). */
  structured: Prisma.InputJsonValue;
  /** Ofertas devueltas, para el `GroundingGuard`. */
  offers: OfferSummary[];
}

/** Compacta una oferta para el modelo: sin descripciones ni datos crudos (ahorra tokens). */
export function compactOffer(offer: OfferSummary): Record<string, unknown> {
  return {
    offerId: offer.id,
    title: offer.title,
    price: offer.price,
    currency: offer.currency,
    ...(offer.originalPrice !== null ? { originalPrice: offer.originalPrice } : {}),
    store: offer.storeName,
    availability: offer.availability,
    ...(offer.freeShipping !== null ? { freeShipping: offer.freeShipping } : {}),
    ...(offer.shippingCost !== null ? { shippingCost: offer.shippingCost } : {}),
    attributes: Object.fromEntries(Object.entries(offer.attributes).slice(0, 8)),
    ...(offer.isDemo ? { demo: true } : {}),
  };
}

function issuesOf(error: z.ZodError): string[] {
  return error.issues.slice(0, 8).map((issue) => {
    const path = issue.path.map(String).join('.');
    return path ? `${path}: ${issue.message}` : issue.message;
  });
}

function errorOutcome(message: string, details?: unknown): ToolOutcome {
  const payload = { error: message, ...(details === undefined ? {} : { details }) };
  return {
    content: JSON.stringify(payload),
    isError: true,
    structured: payload,
    offers: [],
  };
}

/** Ejecuta las tools del asistente. Valida los argumentos con zod antes de tocar nada. */
@Injectable()
export class AssistantTools {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly search: ProductSearchService,
    private readonly comparison: PriceComparisonService,
  ) {}

  async execute(name: string, args: unknown, context: ToolContext): Promise<ToolOutcome> {
    switch (name) {
      case 'update_criteria':
        return this.updateCriteria(args, context);
      case 'search_products':
        return this.searchProducts(args, context);
      case 'compare_offers':
        return this.compareOffers(args, context);
      default:
        return errorOutcome(`La herramienta "${name}" no existe.`);
    }
  }

  private async updateCriteria(args: unknown, context: ToolContext): Promise<ToolOutcome> {
    const parsed = SearchCriteriaPatchSchema.safeParse(args);
    if (!parsed.success) {
      return errorOutcome('Argumentos inválidos para update_criteria.', issuesOf(parsed.error));
    }
    let criteria: SearchCriteria;
    try {
      criteria = await this.conversations.applyCriteriaPatch(context.conversationId, parsed.data);
    } catch (error) {
      // Un patch válido por separado puede dejar los criterios inválidos (p. ej. min > max).
      if (error instanceof z.ZodError) {
        return errorOutcome('Los criterios resultantes no son válidos.', issuesOf(error));
      }
      throw error;
    }
    context.emit({ type: 'criteria', criteria });
    const profile = profileFor(criteria.categorySlug);
    const payload = {
      criteria,
      profile: profile.slug ?? 'generico',
      missing: missingCriteria(profile, criteria)
        .slice(0, 3)
        .map((criterion) => ({
          key: criterion.key,
          question: criterion.question,
          ...(criterion.options ? { options: criterion.options } : {}),
        })),
      canSearch: canSearch(profile, criteria),
    };
    return {
      content: JSON.stringify(payload),
      isError: false,
      structured: { args: parsed.data, ...payload } as Prisma.InputJsonValue,
      offers: [],
    };
  }

  private async searchProducts(args: unknown, context: ToolContext): Promise<ToolOutcome> {
    const parsed = SearchProductsArgsSchema.safeParse(args ?? {});
    if (!parsed.success) {
      return errorOutcome('Argumentos inválidos para search_products.', issuesOf(parsed.error));
    }
    const conversation = await this.conversations.getCriteria(context.conversationId);
    const query = criteriaToQuery(conversation, {
      pageSize: CHAT_SEARCH_PAGE_SIZE,
      ...(parsed.data.page ? { page: parsed.data.page } : {}),
      ...(parsed.data.sort ? { sort: parsed.data.sort } : {}),
    });
    if (!query) {
      return errorOutcome(
        'Falta el texto de búsqueda. Llama primero a update_criteria con "text" (p. ej. "armario").',
      );
    }

    context.emit({ type: 'status', stage: 'searching' });
    const response = await this.search.search(query, {
      userId: context.userId,
      conversationId: context.conversationId,
      source: 'chat',
      signal: context.signal,
    });
    context.emit({
      type: 'results',
      searchId: response.searchId,
      offers: response.results,
      total: response.total,
      storeStatuses: response.storeStatuses,
    });

    const failedStores = response.storeStatuses
      .filter((status) => status.status !== 'ok')
      .map((status) => ({ store: status.storeName, status: status.status }));
    const content = {
      total: response.total,
      page: response.page,
      hasMore: response.hasMore,
      offers: response.results.map(compactOffer),
      ...(failedStores.length ? { storesWithoutResults: failedStores } : {}),
    };
    return {
      content: JSON.stringify(content),
      isError: false,
      structured: {
        args: parsed.data,
        query,
        searchId: response.searchId,
        total: response.total,
        storeStatuses: response.storeStatuses,
        offers: response.results,
      } as unknown as Prisma.InputJsonValue,
      offers: response.results,
    };
  }

  private async compareOffers(args: unknown, context: ToolContext): Promise<ToolOutcome> {
    const parsed = CompareOffersArgsSchema.safeParse(args);
    if (!parsed.success) {
      return errorOutcome('Argumentos inválidos para compare_offers.', issuesOf(parsed.error));
    }
    const offerIds = [...new Set(parsed.data.offerIds)];
    if (offerIds.length < MIN_COMPARE_OFFERS) {
      return errorOutcome('Necesito al menos 2 ofertas distintas para comparar.');
    }
    const criteria = await this.conversations.getCriteria(context.conversationId);
    let comparison;
    try {
      comparison = await this.comparison.compare({
        offerIds,
        preferences: {
          ...(criteria.budget ? { budget: criteria.budget } : {}),
          attributes: criteria.attributes ?? [],
          priority: parsed.data.priority ?? 'total',
        },
      });
    } catch (error) {
      if (error instanceof DomainError && error.code === 'OFFER_NOT_FOUND') {
        return errorOutcome('Alguna oferta no existe. Usa offerId devueltos por search_products.');
      }
      throw error;
    }
    context.emit({ type: 'comparison', comparison });

    const totals = new Map(comparison.totals.map((total) => [total.offerId, total]));
    const content = {
      bestOfferId: comparison.bestOfferId,
      ranking: comparison.ranking.map((entry) => {
        const offer = comparison.offers.find((candidate) => candidate.id === entry.offerId);
        const total = totals.get(entry.offerId);
        return {
          offerId: entry.offerId,
          position: entry.position,
          store: offer?.storeName,
          price: total?.price,
          total: total?.total,
          shippingKnown: total?.shippingKnown,
          excluded: entry.excluded,
          reasons: entry.reasons,
        };
      }),
      differences: comparison.rows
        .filter((row) => row.differs && !['store', 'price', 'shipping', 'total'].includes(row.key))
        .map((row) => ({
          attribute: row.label,
          unit: row.unit,
          values: Object.fromEntries(row.cells.map((cell) => [cell.offerId, cell.value])),
        })),
    };
    return {
      content: JSON.stringify(content),
      isError: false,
      structured: {
        args: parsed.data,
        comparison,
      } as unknown as Prisma.InputJsonValue,
      offers: comparison.offers,
    };
  }
}
