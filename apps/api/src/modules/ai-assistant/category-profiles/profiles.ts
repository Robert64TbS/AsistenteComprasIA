import type { CategoryProfile } from './category-profile';

const budget = (question = '¿Cuánto quieres gastar como máximo?') => ({
  key: 'budget',
  label: 'Presupuesto',
  priority: 1,
  question,
  unit: 'PEN',
});

export const armariosProfile: CategoryProfile = {
  slug: 'muebles/armarios',
  name: 'Armarios y roperos',
  searchTerm: 'armario',
  keywords: ['armario', 'ropero', 'closet', 'guardarropa', 'clóset'],
  criteria: [
    budget(),
    {
      key: 'width_cm',
      label: 'Ancho',
      priority: 2,
      question: '¿Cuánto espacio de ancho tienes para el armario?',
      unit: 'cm',
    },
    {
      key: 'material',
      label: 'Material',
      priority: 3,
      question: '¿Prefieres algún material?',
      options: ['melamina', 'madera', 'metal', 'tela'],
    },
    {
      key: 'doors',
      label: 'Puertas',
      priority: 4,
      question: '¿Lo quieres con puertas batientes, corredizas o sin puertas?',
      options: ['batientes', 'corredizas', 'sin puertas'],
    },
    {
      key: 'color',
      label: 'Color',
      priority: 5,
      question: '¿Algún color en mente?',
      options: ['blanco', 'nogal', 'negro', 'gris', 'roble'],
    },
  ],
  minCriteriaToSearch: ['budget'],
};

export const escritoriosProfile: CategoryProfile = {
  slug: 'muebles/escritorios',
  name: 'Escritorios',
  searchTerm: 'escritorio',
  keywords: ['escritorio', 'mesa de trabajo', 'mesa de estudio', 'mesa para computadora'],
  criteria: [
    budget(),
    {
      key: 'use',
      label: 'Uso',
      priority: 2,
      question: '¿Para qué lo vas a usar principalmente?',
      options: ['estudio', 'oficina en casa', 'gaming'],
    },
    {
      key: 'width_cm',
      label: 'Ancho',
      priority: 3,
      question: '¿Cuánto espacio de ancho tienes?',
      unit: 'cm',
    },
    {
      key: 'material',
      label: 'Material',
      priority: 4,
      question: '¿Prefieres algún material?',
      options: ['melamina', 'madera', 'metal', 'vidrio'],
    },
    {
      key: 'drawers',
      label: 'Cajones',
      priority: 5,
      question: '¿Necesitas cajones?',
      options: ['sí', 'no'],
    },
  ],
  minCriteriaToSearch: ['budget'],
};

export const laptopsProfile: CategoryProfile = {
  slug: 'tecnologia/laptops',
  name: 'Laptops',
  searchTerm: 'laptop',
  keywords: ['laptop', 'notebook', 'portatil', 'portátil', 'computadora portatil', 'macbook'],
  criteria: [
    budget(),
    {
      key: 'use',
      label: 'Uso',
      priority: 2,
      question: '¿Para qué la vas a usar?',
      options: ['estudios', 'oficina', 'diseño', 'programación', 'gaming'],
    },
    {
      key: 'ram_gb',
      label: 'Memoria RAM',
      priority: 3,
      question: '¿Cuánta memoria RAM necesitas como mínimo?',
      unit: 'GB',
      options: ['8', '16', '32'],
    },
    {
      key: 'screen_in',
      label: 'Pantalla',
      priority: 4,
      question: '¿De qué tamaño prefieres la pantalla?',
      unit: 'pulgadas',
      options: ['13', '14', '15.6', '16'],
    },
    {
      key: 'storage_gb',
      label: 'Almacenamiento',
      priority: 5,
      question: '¿Cuánto almacenamiento necesitas?',
      unit: 'GB',
      options: ['256', '512', '1024'],
    },
  ],
  minCriteriaToSearch: ['budget', 'use'],
};

export const refrigeradorasProfile: CategoryProfile = {
  slug: 'electrohogar/refrigeradoras',
  name: 'Refrigeradoras',
  searchTerm: 'refrigeradora',
  keywords: ['refrigeradora', 'refrigerador', 'refri', 'nevera', 'frigider', 'congeladora'],
  criteria: [
    budget(),
    {
      key: 'capacity_l',
      label: 'Capacidad',
      priority: 2,
      question: '¿Para cuántas personas es, o qué capacidad buscas en litros?',
      unit: 'L',
    },
    {
      key: 'fridge_type',
      label: 'Tipo',
      priority: 3,
      question: '¿Qué tipo prefieres?',
      options: ['top freezer', 'bottom freezer', 'side by side', 'french door'],
    },
    {
      key: 'no_frost',
      label: 'No Frost',
      priority: 4,
      question: '¿La quieres No Frost (sin escarcha)?',
      options: ['sí', 'no me importa'],
    },
    {
      key: 'color',
      label: 'Acabado',
      priority: 5,
      question: '¿Algún acabado en mente?',
      options: ['blanco', 'acero inoxidable', 'negro'],
    },
  ],
  minCriteriaToSearch: ['budget'],
};

/** Para categorías sin perfil propio: presupuesto, uso y preferencias. */
export const genericProfile: CategoryProfile = {
  slug: null,
  name: 'Genérico',
  searchTerm: '',
  keywords: [],
  criteria: [
    budget(),
    {
      key: 'use',
      label: 'Uso',
      priority: 2,
      question: '¿Para qué lo vas a usar?',
    },
    {
      key: 'brand',
      label: 'Marca',
      priority: 3,
      question: '¿Prefieres alguna marca?',
    },
  ],
  minCriteriaToSearch: ['budget'],
};

export const CATEGORY_PROFILES: readonly CategoryProfile[] = [
  armariosProfile,
  escritoriosProfile,
  laptopsProfile,
  refrigeradorasProfile,
];

/** Perfil de la categoría, o el genérico si no tiene uno propio. */
export function profileFor(categorySlug: string | undefined): CategoryProfile {
  return CATEGORY_PROFILES.find((profile) => profile.slug === categorySlug) ?? genericProfile;
}

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/** Detecta la categoría por palabras clave. Lo usa el modo demo; la IA real elige el slug. */
export function detectProfile(text: string): CategoryProfile | null {
  const folded = fold(text);
  return (
    CATEGORY_PROFILES.find((profile) =>
      profile.keywords.some((keyword) => new RegExp(`\\b${fold(keyword)}`).test(folded)),
    ) ?? null
  );
}

export { fold as foldText };
