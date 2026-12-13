/**
 * Detección de importes en texto libre ("S/ 1,299.90", "800 soles", "PEN 450"). La usa el
 * `GroundingGuard` para comprobar que el modelo no inventa precios.
 */

const NUMBER = String.raw`\d{1,3}(?:[.,\s]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const AMOUNT_PATTERNS = [
  new RegExp(String.raw`(?:S\/\.?|PEN|US\$|\$)\s*(${NUMBER})`, 'giu'),
  new RegExp(String.raw`(${NUMBER})\s*(?:soles|nuevos soles|lucas|d[oó]lares|PEN)\b`, 'giu'),
];

/** "1,299.90" | "1.299,90" | "1 299" | "2.500" → número. `null` si no se entiende. */
export function parseAmount(raw: string): number | null {
  const text = raw.replace(/\s/g, '');
  const lastDot = text.lastIndexOf('.');
  const lastComma = text.lastIndexOf(',');
  let normalized: string;
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? '.' : ',';
    const thousands = decimal === '.' ? ',' : '.';
    normalized = text.split(thousands).join('').replace(decimal, '.');
  } else if (lastDot >= 0 || lastComma >= 0) {
    const separator = lastDot >= 0 ? '.' : ',';
    const parts = text.split(separator);
    const tail = parts.at(-1) ?? '';
    // Separador repetido o seguido de exactamente 3 cifras: miles. Si no, decimales.
    normalized = parts.length > 2 || tail.length === 3 ? parts.join('') : parts.join('.');
  } else {
    normalized = text;
  }
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

export function extractAmounts(text: string): number[] {
  const amounts: number[] = [];
  for (const pattern of AMOUNT_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const value = parseAmount(match[1] ?? '');
      if (value !== null) amounts.push(value);
    }
  }
  return amounts;
}

/** Compara importes al céntimo (tolerancia 0). */
export function amountKey(value: number): string {
  return value.toFixed(2);
}
