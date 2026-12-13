import { describe, expect, it } from 'vitest';
import { ApiErrorResponseSchema, HealthResponseSchema } from './index';

describe('ApiErrorResponseSchema', () => {
  it('acepta un error con el formato uniforme', () => {
    const result = ApiErrorResponseSchema.safeParse({
      statusCode: 404,
      code: 'OFFER_NOT_FOUND',
      message: 'La oferta no existe',
      requestId: 'abc',
    });
    expect(result.success).toBe(true);
  });

  it('rechaza códigos que no son UPPER_SNAKE_CASE', () => {
    const result = ApiErrorResponseSchema.safeParse({
      statusCode: 500,
      code: 'internalError',
      message: 'x',
      requestId: 'abc',
    });
    expect(result.success).toBe(false);
  });
});

describe('HealthResponseSchema', () => {
  it('acepta una respuesta de salud válida', () => {
    const result = HealthResponseSchema.safeParse({
      status: 'ok',
      checks: {
        database: { status: 'up', latencyMs: 3 },
        redis: { status: 'up', latencyMs: 1 },
      },
      timestamp: new Date().toISOString(),
    });
    expect(result.success).toBe(true);
  });
});
