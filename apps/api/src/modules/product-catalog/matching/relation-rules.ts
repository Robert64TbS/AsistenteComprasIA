/**
 * Reglas para relacionar productos **distintos** de la misma categoría (Fase 7, sin IA):
 * `EQUIVALENT` si coinciden todos los atributos clave que ambos informan, `ALTERNATIVE` si
 * coincide al menos la mitad. Nunca se usan para decir que dos ofertas son el mismo producto.
 */
export type RuleAttribute =
  | { key: string; kind: 'number'; relativeTolerance?: number; absoluteTolerance?: number }
  | { key: string; kind: 'text' };

export const RELATION_RULES: Record<string, RuleAttribute[]> = {
  'muebles/armarios': [
    { key: 'width_cm', kind: 'number', relativeTolerance: 0.1 },
    { key: 'material', kind: 'text' },
    { key: 'door_count', kind: 'number' },
    { key: 'doors', kind: 'text' },
  ],
  'muebles/escritorios': [
    { key: 'width_cm', kind: 'number', relativeTolerance: 0.1 },
    { key: 'material', kind: 'text' },
    { key: 'drawers', kind: 'number' },
  ],
  'muebles/sillas': [
    { key: 'use', kind: 'text' },
    { key: 'material', kind: 'text' },
  ],
  'tecnologia/laptops': [
    { key: 'ram_gb', kind: 'number' },
    { key: 'storage_gb', kind: 'number' },
    { key: 'screen_in', kind: 'number', absoluteTolerance: 1 },
  ],
  'tecnologia/celulares': [
    { key: 'ram_gb', kind: 'number' },
    { key: 'storage_gb', kind: 'number' },
    { key: 'screen_in', kind: 'number', absoluteTolerance: 0.3 },
  ],
  'tecnologia/televisores': [
    { key: 'screen_in', kind: 'number', absoluteTolerance: 1 },
    { key: 'resolution', kind: 'text' },
  ],
  'electrohogar/refrigeradoras': [
    { key: 'capacity_l', kind: 'number', relativeTolerance: 0.1 },
    { key: 'no_frost', kind: 'text' },
    { key: 'fridge_type', kind: 'text' },
  ],
  'electrohogar/lavadoras': [
    { key: 'capacity_kg', kind: 'number', relativeTolerance: 0.1 },
    { key: 'load_type', kind: 'text' },
  ],
};

export type Spec = ReadonlyMap<string, string | number>;

export interface RelationVerdict {
  type: 'EQUIVALENT' | 'ALTERNATIVE';
  confidence: number;
  compared: number;
  matched: number;
}

function sameValue(rule: RuleAttribute, a: string | number, b: string | number): boolean {
  if (rule.kind === 'text') return String(a) === String(b);
  if (typeof a !== 'number' || typeof b !== 'number') return false;
  const diff = Math.abs(a - b);
  if (rule.absoluteTolerance !== undefined) return diff <= rule.absoluteTolerance;
  if (rule.relativeTolerance !== undefined) {
    return diff <= rule.relativeTolerance * Math.max(Math.abs(a), Math.abs(b));
  }
  return diff === 0;
}

/**
 * Compara dos fichas con las reglas de la categoría. Hacen falta al menos 2 atributos
 * informados por ambos; con menos, no se relacionan (no hay base para decirlo).
 */
export function compareSpecs(category: string, a: Spec, b: Spec): RelationVerdict | null {
  const rules = RELATION_RULES[category];
  if (!rules) return null;
  let compared = 0;
  let matched = 0;
  for (const rule of rules) {
    const left = a.get(rule.key);
    const right = b.get(rule.key);
    if (left === undefined || right === undefined) continue;
    compared++;
    if (sameValue(rule, left, right)) matched++;
  }
  if (compared < 2) return null;
  const coverage = compared / rules.length;
  if (matched === compared) {
    return {
      type: 'EQUIVALENT',
      confidence: Math.round((0.6 + 0.35 * coverage) * 100) / 100,
      compared,
      matched,
    };
  }
  if (matched / compared >= 0.5) {
    return {
      type: 'ALTERNATIVE',
      confidence: Math.round(0.5 * (matched / compared) * 100) / 100,
      compared,
      matched,
    };
  }
  return null;
}
