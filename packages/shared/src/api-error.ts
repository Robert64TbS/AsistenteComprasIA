import { z } from 'zod';

/**
 * Formato único de error que devuelve la API (DEVELOPMENT_GUIDELINES.md §4).
 * Nunca incluye stack, SQL ni mensajes de proveedores externos.
 */
export const ApiErrorResponseSchema = z.object({
  statusCode: z.number().int().min(400).max(599),
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
  message: z.string(),
  requestId: z.string(),
  /** Solo en errores de validación de entrada: qué campos fallaron. */
  details: z.array(z.string()).optional(),
});

export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;
