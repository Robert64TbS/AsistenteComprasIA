import {
  BadRequestException,
  HttpStatus,
  Logger,
  NotFoundException,
  type ArgumentsHost,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { ApiErrorResponseSchema } from '@asistente-compras/shared';
import { DomainError } from '../../errors/domain-error';
import { RequestValidationError } from '../../errors/request-validation.error';
import { AllExceptionsFilter } from '../all-exceptions.filter';

function run(exception: unknown) {
  const json = jest.fn<undefined, [unknown]>();
  const status = jest.fn<{ json: typeof json }, [number]>().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ id: 'req-1', method: 'GET', url: '/x' }),
      getResponse: () => ({ status, headersSent: false }),
    }),
  } as unknown as ArgumentsHost;

  new AllExceptionsFilter().catch(exception, host);
  const body: unknown = json.mock.calls[0]?.[0];
  expect(ApiErrorResponseSchema.safeParse(body).success).toBe(true);
  return { statusCode: status.mock.calls[0]?.[0], body: body as Record<string, unknown> };
}

describe('AllExceptionsFilter', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('traduce un DomainError a su status y code', () => {
    const { statusCode, body } = run(
      new DomainError('OFFER_NOT_FOUND', 'La oferta no existe', HttpStatus.NOT_FOUND),
    );
    expect(statusCode).toBe(404);
    expect(body).toEqual({
      statusCode: 404,
      code: 'OFFER_NOT_FOUND',
      message: 'La oferta no existe',
      requestId: 'req-1',
    });
  });

  it('incluye details en errores de validación', () => {
    const { body } = run(new RequestValidationError(['email: email must be an email']));
    expect(body.code).toBe('VALIDATION_ERROR');
    expect(body.details).toEqual(['email: email must be an email']);
  });

  it('usa un mensaje propio para HttpException, no el de Nest', () => {
    const { statusCode, body } = run(new NotFoundException('Cannot GET /secret-route'));
    expect(statusCode).toBe(404);
    expect(body.code).toBe('NOT_FOUND');
    expect(body.message).toBe('El recurso no existe');
  });

  it('responde 429 uniforme al superar el rate limit', () => {
    const { statusCode, body } = run(new ThrottlerException());
    expect(statusCode).toBe(429);
    expect(body.code).toBe('TOO_MANY_REQUESTS');
  });

  it('oculta el detalle de errores desconocidos y los registra en el log', () => {
    const error = new Error('relation "users" does not exist');
    const { statusCode, body } = run(error);
    expect(statusCode).toBe(500);
    expect(body).toEqual({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: 'Ocurrió un error inesperado',
      requestId: 'req-1',
    });
    expect(JSON.stringify(body)).not.toContain('users');
    expect(Logger.prototype.error).toHaveBeenCalled();
  });

  it('respeta errores 4xx de body-parser (JSON mal formado)', () => {
    const parseError = Object.assign(new SyntaxError('Unexpected token } in JSON'), {
      status: 400,
      expose: true,
    });
    const { statusCode, body } = run(parseError);
    expect(statusCode).toBe(400);
    expect(body.code).toBe('BAD_REQUEST');
    expect(String(body.message)).not.toContain('Unexpected');
  });

  it('trata BadRequestException genérica como BAD_REQUEST', () => {
    const { body } = run(new BadRequestException('detalle interno'));
    expect(body.code).toBe('BAD_REQUEST');
    expect(body.message).toBe('La solicitud no es válida');
  });
});
