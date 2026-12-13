import { z } from 'zod';
import { toProviderJsonSchema } from '../internal/json-schema';

describe('toProviderJsonSchema', () => {
  it('quita restricciones no portables y cierra los objetos', () => {
    const schema = toProviderJsonSchema(
      z.object({
        text: z.string().min(2).max(200),
        page: z.number().int().min(1).default(1),
        tags: z.array(z.string()).max(3),
      }),
    );
    expect(schema).toEqual({
      type: 'object',
      properties: {
        text: { type: 'string' },
        page: { type: 'integer' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['text', 'tags'],
      additionalProperties: false,
    });
  });
});
