import { HttpStatus } from '@nestjs/common';

/**
 * Error de negocio con un `code` estable (DEVELOPMENT_GUIDELINES.md §4).
 * El `AllExceptionsFilter` lo traduce a HTTP con el formato uniforme.
 * `message` se muestra al usuario, así que va en español y sin datos internos.
 */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly httpStatus: HttpStatus = HttpStatus.BAD_REQUEST,
    readonly details?: readonly string[],
  ) {
    super(message);
    this.name = new.target.name;
  }
}
