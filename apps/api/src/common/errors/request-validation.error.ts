import { HttpStatus } from '@nestjs/common';
import { DomainError } from './domain-error';

/** Entrada HTTP que no pasa el `ValidationPipe`. `details` lista los campos con problema. */
export class RequestValidationError extends DomainError {
  constructor(details: readonly string[]) {
    super('VALIDATION_ERROR', 'Los datos enviados no son válidos', HttpStatus.BAD_REQUEST, details);
  }
}
