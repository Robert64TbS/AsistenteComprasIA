import { createHash } from 'node:crypto';
import type { ProductSearchQuery } from '@asistente-compras/shared';

/** JSON con las claves ordenadas: dos objetos iguales dan siempre el mismo texto. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Hash de la búsqueda sin paginación: todas las páginas comparten resultado en caché y en
 * `SearchQuery.criteriaHash`. El texto se compara en minúsculas y sin espacios repetidos.
 */
export function criteriaHash(query: ProductSearchQuery): string {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- se excluye la paginación
  const { page, pageSize, ...criteria } = query;
  const normalized = {
    ...criteria,
    text: criteria.text.toLowerCase().replace(/\s+/g, ' ').trim(),
    attributes: [...criteria.attributes].sort((a, b) => a.key.localeCompare(b.key)),
    stores: criteria.stores ? [...criteria.stores].sort() : undefined,
  };
  return createHash('sha1').update(stableStringify(normalized)).digest('hex');
}
