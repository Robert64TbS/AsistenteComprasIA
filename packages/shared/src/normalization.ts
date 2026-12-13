/**
 * Normalización de marca y modelo para la clave natural de `Product` (`brandKey`, `modelKey`).
 * Funciones puras: las usan la API al guardar y los tests de matching (DATABASE_DESIGN.md §5).
 */

/** Valores que los vendedores ponen cuando no hay dato. Nunca deben producir una clave. */
const PLACEHOLDERS = new Set([
  'na',
  'n a',
  'no aplica',
  'none',
  'null',
  'generico',
  'generica',
  'generic',
  'sin marca',
  'sin modelo',
  'otro',
  'otros',
  'varios',
  'unico',
  'standard',
  'estandar',
  '0',
  '-',
]);

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '');
}

/** Minúsculas, sin tildes, cualquier símbolo pasa a espacio y se colapsan los espacios. */
function toWords(value: string): string {
  return stripAccents(value)
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, ' ')
    .trim();
}

/** `"  SAMSUNG "` → `"samsung"`, `"Hewlett-Packard"` → `"hewlett packard"`. `null` si no hay dato útil. */
export function normalizeBrandKey(brand: string | null | undefined): string | null {
  if (!brand) return null;
  const words = toWords(brand);
  if (!words || PLACEHOLDERS.has(words)) return null;
  return words;
}

/**
 * `"RT38K-5930 S8"` → `"rt38k5930s8"`. Sin espacios ni símbolos, para que la forma de escribir
 * el modelo no cree productos distintos. `null` si no hay dato útil o es demasiado corto para
 * identificar un modelo (≤ 2 caracteres: "A1", "XL").
 */
export function normalizeModelKey(model: string | null | undefined): string | null {
  if (!model) return null;
  const words = toWords(model);
  if (!words || PLACEHOLDERS.has(words)) return null;
  const key = words.replace(/ /g, '');
  return key.length > 2 ? key : null;
}

/** GTIN/EAN/UPC: solo dígitos, 8, 12, 13 o 14, con dígito verificador válido. */
export function normalizeGtin(gtin: string | null | undefined): string | null {
  if (!gtin) return null;
  const digits = gtin.replace(/\D/g, '');
  if (![8, 12, 13, 14].includes(digits.length)) return null;
  if (/^0+$/.test(digits)) return null;
  const body = digits.slice(0, -1);
  const check = Number(digits.at(-1));
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    // Pesos 3,1,3,1... contando desde el dígito más cercano al verificador.
    const weight = (body.length - i) % 2 === 1 ? 3 : 1;
    sum += Number(body[i]) * weight;
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === check ? digits.padStart(14, '0') : null;
}

/** Minúsculas, sin tildes ni símbolos: para comparar textos ("Melamína" = "melamina"). */
export function foldText(value: string): string {
  return toWords(value);
}

const STOPWORDS = new Set([
  'de',
  'del',
  'la',
  'el',
  'los',
  'las',
  'un',
  'una',
  'unos',
  'unas',
  'y',
  'o',
  'u',
  'con',
  'sin',
  'para',
  'por',
  'en',
  'a',
  'al',
  'que',
  'mi',
  'me',
  'quiero',
  'busco',
  'necesito',
  'algo',
  'tipo',
  'muy',
  'mas',
  'menos',
  'hasta',
  'entre',
  'soles',
  'precio',
]);

/** Palabras con significado de una búsqueda, ya plegadas y sin repetir. */
export function searchTokens(text: string): string[] {
  const words = toWords(text)
    .split(' ')
    .filter((word) => word.length >= 2 && !STOPWORDS.has(word));
  return [...new Set(words)];
}

/** Sinónimos de color → nombre canónico. Lo que no está aquí queda plegado tal cual. */
const COLOR_SYNONYMS: Record<string, string> = {
  black: 'negro',
  negra: 'negro',
  white: 'blanco',
  blanca: 'blanco',
  silver: 'plateado',
  plata: 'plateado',
  plateada: 'plateado',
  gray: 'gris',
  grey: 'gris',
  grafito: 'gris oscuro',
  'gris grafito': 'gris oscuro',
  blue: 'azul',
  red: 'rojo',
  roja: 'rojo',
  green: 'verde',
  gold: 'dorado',
  dorada: 'dorado',
  pink: 'rosado',
  rosa: 'rosado',
  rosada: 'rosado',
  inox: 'acero inoxidable',
  inoxidable: 'acero inoxidable',
  'stainless steel': 'acero inoxidable',
  walnut: 'nogal',
  oak: 'roble',
  wengue: 'wengue',
  wenge: 'wengue',
};

/** `"Negra"` → `"negro"`, `"Inox"` → `"acero inoxidable"`. Sirve para separar variantes por color. */
export function normalizeColor(color: string | null | undefined): string | null {
  if (!color) return null;
  const words = toWords(color);
  if (!words || PLACEHOLDERS.has(words)) return null;
  return COLOR_SYNONYMS[words] ?? words;
}

const MATERIAL_SYNONYMS: Record<string, string> = {
  melamine: 'melamina',
  melaminico: 'melamina',
  'aglomerado melaminico': 'melamina',
  'tablero melaminico': 'melamina',
  'mdf melaminico': 'melamina',
  'fibra de densidad media': 'mdf',
  wood: 'madera',
  'madera maciza': 'madera',
  'madera solida': 'madera',
  pino: 'madera',
  metal: 'metal',
  metalico: 'metal',
  acero: 'metal',
  steel: 'metal',
  glass: 'vidrio',
  plastic: 'plastico',
  polipropileno: 'plastico',
};

/** `"Tablero melamínico"` → `"melamina"`. */
export function normalizeMaterial(material: string | null | undefined): string | null {
  if (!material) return null;
  const words = toWords(material);
  if (!words || PLACEHOLDERS.has(words)) return null;
  return MATERIAL_SYNONYMS[words] ?? words;
}

/** Factores hacia la unidad base de cada magnitud (cm, kg, L, GB, pulgadas). */
const UNIT_TABLE: Record<string, { base: string; factor: number }> = {
  mm: { base: 'cm', factor: 0.1 },
  cm: { base: 'cm', factor: 1 },
  m: { base: 'cm', factor: 100 },
  g: { base: 'kg', factor: 0.001 },
  kg: { base: 'kg', factor: 1 },
  lb: { base: 'kg', factor: 0.453592 },
  ml: { base: 'l', factor: 0.001 },
  l: { base: 'l', factor: 1 },
  mb: { base: 'gb', factor: 1 / 1024 },
  gb: { base: 'gb', factor: 1 },
  tb: { base: 'gb', factor: 1024 },
  pulgadas: { base: 'pulgadas', factor: 1 },
  pulgada: { base: 'pulgadas', factor: 1 },
  in: { base: 'pulgadas', factor: 1 },
  '"': { base: 'pulgadas', factor: 1 },
};

/**
 * Convierte entre unidades de la misma magnitud (`convertUnit(1.2, 'm', 'cm')` → 120).
 * Devuelve null si alguna unidad no se conoce o son de magnitudes distintas.
 */
export function convertUnit(value: number, from: string, to: string): number | null {
  const source = UNIT_TABLE[from.trim().toLowerCase()];
  const target = UNIT_TABLE[to.trim().toLowerCase()];
  if (!source || !target || source.base !== target.base) return null;
  return Math.round(((value * source.factor) / target.factor) * 1000) / 1000;
}
