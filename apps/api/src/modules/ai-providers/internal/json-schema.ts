import { z } from 'zod';
import type { JsonSchema } from '../domain/ai-provider';

/**
 * Palabras clave que no todos los proveedores aceptan en esquemas de tools o de salida
 * estructurada. Se quitan del esquema que ve el modelo; las restricciones siguen
 * aplicándose al validar la respuesta con zod.
 */
const UNSUPPORTED_KEYWORDS = new Set([
  '$schema',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minItems',
  'maxItems',
  'pattern',
  'format',
  'default',
]);

function clean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(clean);
  if (node === null || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (UNSUPPORTED_KEYWORDS.has(key)) continue;
    out[key] = clean(value);
  }
  if (out['type'] === 'object' && !('additionalProperties' in out)) {
    out['additionalProperties'] = false;
  }
  return out;
}

/** Esquema JSON "portable" (OpenAI y Anthropic) a partir de un esquema zod. */
export function toProviderJsonSchema(schema: z.ZodType): JsonSchema {
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
  return clean(json) as JsonSchema;
}
