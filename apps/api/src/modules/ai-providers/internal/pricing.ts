import type { AiPricing } from '../../../config/env.schema';
import type { AiUsage } from '../domain/ai-provider';

const PER_MILLION = 1_000_000;

/**
 * Coste en USD de una llamada según `AI_PRICING_JSON`. Busca el modelo exacto y, si no está,
 * la clave más larga que sea prefijo del nombre devuelto por el proveedor (p. ej. versiones con
 * fecha). Sin precio configurado, el coste es 0 y se registran igualmente los tokens.
 */
export function computeCostUsd(pricing: AiPricing, model: string, usage: AiUsage): number {
  const price =
    pricing[model] ??
    Object.entries(pricing)
      .filter(([key]) => model.startsWith(key))
      .sort(([a], [b]) => b.length - a.length)[0]?.[1];
  if (!price) return 0;
  const cached = Math.min(usage.cachedInputTokens, usage.inputTokens);
  const uncached = usage.inputTokens - cached;
  const cost =
    (uncached * price.input +
      cached * (price.cachedInput ?? price.input) +
      usage.outputTokens * price.output) /
    PER_MILLION;
  return Math.round(cost * 1_000_000) / 1_000_000;
}
