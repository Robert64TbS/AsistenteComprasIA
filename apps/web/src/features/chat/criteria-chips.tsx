import {
  attributeLabel,
  type SearchCriteria,
  type SearchCriteriaPatch,
} from '@asistente-compras/shared';
import { formatPrice } from '@/lib/format';

function attributeText(attribute: NonNullable<SearchCriteria['attributes']>[number]): string {
  const { label, unit } = attributeLabel(attribute.key);
  const value = Array.isArray(attribute.value)
    ? attribute.value.join(' o ')
    : String(attribute.value);
  const op = attribute.op === 'lte' ? 'hasta ' : attribute.op === 'gte' ? 'desde ' : '';
  return `${label}: ${op}${value}${unit ? ` ${unit}` : ''}`;
}

function budgetText(budget: NonNullable<SearchCriteria['budget']>): string {
  if (budget.min !== undefined && budget.max !== undefined) {
    return `${formatPrice(budget.min)} a ${formatPrice(budget.max)}`;
  }
  if (budget.max !== undefined) return `hasta ${formatPrice(budget.max)}`;
  return `desde ${formatPrice(budget.min ?? 0)}`;
}

/** Filtros de la conversación como chips. Quitar uno no gasta IA (PATCH de criterios). */
export function CriteriaChips({
  criteria,
  onChange,
  disabled,
}: {
  criteria: SearchCriteria;
  onChange: (patch: SearchCriteriaPatch) => void;
  disabled?: boolean;
}) {
  const chips: { key: string; text: string; patch: SearchCriteriaPatch | null }[] = [];
  if (criteria.text) chips.push({ key: 'text', text: `Buscando: ${criteria.text}`, patch: null });
  if (criteria.budget) {
    chips.push({
      key: 'budget',
      text: `Presupuesto: ${budgetText(criteria.budget)}`,
      patch: { clear: ['budget'] },
    });
  }
  for (const attribute of criteria.attributes ?? []) {
    chips.push({
      key: `attr-${attribute.key}`,
      text: attributeText(attribute),
      patch: { removeAttributes: [attribute.key] },
    });
  }
  if (criteria.condition && criteria.condition !== 'new') {
    chips.push({
      key: 'condition',
      text: criteria.condition === 'used' ? 'Usado' : 'Nuevo o usado',
      patch: { clear: ['condition'] },
    });
  }
  if (!chips.length) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Filtros de la conversación">
      {chips.map((chip) => (
        <li
          key={chip.key}
          className="flex items-center gap-1 rounded-full border bg-muted px-3 py-1 text-xs"
        >
          {chip.text}
          {chip.patch && (
            <button
              type="button"
              className="rounded-full px-1 text-muted-foreground hover:text-foreground disabled:opacity-50"
              aria-label={`Quitar ${chip.text}`}
              disabled={disabled}
              onClick={() => {
                if (chip.patch) onChange(chip.patch);
              }}
            >
              ×
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
