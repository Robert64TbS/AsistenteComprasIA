import {
  CategorySummarySchema,
  SearchResponseSchema,
  type ProductSearchQuery,
} from '@asistente-compras/shared';
import { z } from 'zod';
import { apiJson } from '@/lib/api/client';

export const CatalogFiltersSchema = z.object({
  q: z.string().trim().default(''),
  cat: z.string().default(''),
  min: z.coerce.number().positive().optional().catch(undefined),
  max: z.coerce.number().positive().optional().catch(undefined),
  cond: z.enum(['new', 'used', 'any']).catch('new'),
  sort: z.enum(['relevance', 'price_asc', 'price_desc']).catch('relevance'),
  page: z.coerce.number().int().min(1).max(50).catch(1),
});
export type CatalogFilters = z.infer<typeof CatalogFiltersSchema>;

export const PAGE_SIZE = 12;

/** Filtros de la URL → `ProductSearchQuery`. Sin texto no se busca. */
export function filtersToQuery(filters: CatalogFilters): ProductSearchQuery | null {
  if (filters.q.length < 2) return null;
  const budget =
    filters.min !== undefined || filters.max !== undefined
      ? {
          ...(filters.min !== undefined ? { min: filters.min } : {}),
          ...(filters.max !== undefined ? { max: filters.max } : {}),
          currency: 'PEN' as const,
        }
      : undefined;
  return {
    text: filters.q,
    ...(filters.cat ? { categorySlug: filters.cat } : {}),
    ...(budget && (budget.min === undefined || budget.max === undefined || budget.min <= budget.max)
      ? { budget }
      : {}),
    attributes: [],
    condition: filters.cond,
    sort: filters.sort,
    page: filters.page,
    pageSize: PAGE_SIZE,
  };
}

export function filtersFromParams(params: URLSearchParams): CatalogFilters {
  return CatalogFiltersSchema.parse(Object.fromEntries(params));
}

export function filtersToParams(filters: Partial<CatalogFilters>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === '') continue;
    if (key === 'page' && value === 1) continue;
    if (key === 'cond' && value === 'new') continue;
    if (key === 'sort' && value === 'relevance') continue;
    params.set(key, String(value));
  }
  return params;
}

export const searchOffers = (query: ProductSearchQuery) =>
  apiJson('/search', SearchResponseSchema, { method: 'POST', json: query });

export const fetchCategories = () => apiJson('/categories', z.array(CategorySummarySchema));
