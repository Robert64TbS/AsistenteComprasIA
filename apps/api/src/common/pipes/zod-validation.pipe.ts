import { type PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { RequestValidationError } from '../errors/request-validation.error';

/** `["budget.max: Too small", ...]`, el mismo formato `details` que el `ValidationPipe` global. */
export function zodIssuesToDetails(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.map(String).join('.');
    return path ? `${path}: ${issue.message}` : issue.message;
  });
}

/**
 * Valida un parámetro con un esquema zod de `packages/shared` (ARCHITECTURE A9). Se usa por
 * parámetro: `@Body(new ZodValidationPipe(LoginRequestSchema))`. El `ValidationPipe` global no
 * toca estos parámetros porque su tipo no es una clase con decoradores de class-validator.
 */
export class ZodValidationPipe<TSchema extends z.ZodType> implements PipeTransform<
  unknown,
  z.output<TSchema>
> {
  constructor(private readonly schema: TSchema) {}

  transform(value: unknown): z.output<TSchema> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new RequestValidationError(zodIssuesToDetails(result.error));
    }
    return result.data;
  }
}
