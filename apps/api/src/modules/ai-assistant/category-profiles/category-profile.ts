import type { SearchCriteria } from '@asistente-compras/shared';

/**
 * Qué preguntar en cada categoría sin preguntarlo todo (AI_ARCHITECTURE.md §5.2). Son código
 * versionado y testeado, no texto suelto en el prompt.
 */
export interface CriterionSpec {
  /** `budget`, `deliveryLocation` o la clave de un atributo (`width_cm`, `ram_gb`). */
  key: string;
  label: string;
  /** 1 = lo primero que se pregunta. */
  priority: number;
  question: string;
  unit?: string;
  options?: string[];
}

export interface CategoryProfile {
  /** `null` = perfil genérico, para categorías sin perfil propio. */
  slug: string | null;
  name: string;
  /** Término de búsqueda por defecto cuando el usuario solo nombra la categoría. */
  searchTerm: string;
  /** Palabras que delatan la categoría (sin tildes, en minúsculas). */
  keywords: string[];
  criteria: CriterionSpec[];
  /** Con estos criterios ya se puede buscar. */
  minCriteriaToSearch: string[];
}

const SPECIAL_KEYS = new Set(['budget', 'deliveryLocation', 'condition']);

export function isCriterionFilled(key: string, criteria: SearchCriteria): boolean {
  switch (key) {
    case 'budget':
      return criteria.budget?.max !== undefined || criteria.budget?.min !== undefined;
    case 'deliveryLocation':
      return criteria.deliveryLocation !== undefined;
    case 'condition':
      return criteria.condition !== undefined;
    default:
      return SPECIAL_KEYS.has(key)
        ? false
        : (criteria.attributes ?? []).some((attribute) => attribute.key === key);
  }
}

/** Criterios del perfil que aún no tienen valor, por prioridad. */
export function missingCriteria(
  profile: CategoryProfile,
  criteria: SearchCriteria,
): CriterionSpec[] {
  return profile.criteria
    .filter((criterion) => !isCriterionFilled(criterion.key, criteria))
    .sort((a, b) => a.priority - b.priority);
}

/** Se puede buscar si hay texto y están los criterios mínimos del perfil. */
export function canSearch(profile: CategoryProfile, criteria: SearchCriteria): boolean {
  return (
    criteria.text !== undefined &&
    profile.minCriteriaToSearch.every((key) => isCriterionFilled(key, criteria))
  );
}
