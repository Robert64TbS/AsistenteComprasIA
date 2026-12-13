import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { ApiErrorResponse } from '@asistente-compras/shared';
import type { Request, Response } from 'express';
import { DomainError } from '../errors/domain-error';

const DEFAULT_ERRORS: Partial<Record<number, { code: string; message: string }>> = {
  400: { code: 'BAD_REQUEST', message: 'La solicitud no es válida' },
  401: { code: 'UNAUTHORIZED', message: 'Necesitas iniciar sesión' },
  403: { code: 'FORBIDDEN', message: 'No tienes permiso para hacer esto' },
  404: { code: 'NOT_FOUND', message: 'El recurso no existe' },
  405: { code: 'METHOD_NOT_ALLOWED', message: 'Método no permitido' },
  409: { code: 'CONFLICT', message: 'El recurso entra en conflicto con otro' },
  413: { code: 'PAYLOAD_TOO_LARGE', message: 'La solicitud es demasiado grande' },
  415: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Formato de contenido no soportado' },
  429: { code: 'TOO_MANY_REQUESTS', message: 'Demasiadas solicitudes, intenta en un momento' },
  503: { code: 'SERVICE_UNAVAILABLE', message: 'El servicio no está disponible' },
};

const INTERNAL_ERROR = { code: 'INTERNAL_ERROR', message: 'Ocurrió un error inesperado' };

/** Errores de `http-errors` (p. ej. JSON mal formado en body-parser) traen `status` y `expose`. */
function isClientHttpError(error: unknown): error is { status: number } {
  if (typeof error !== 'object' || error === null) return false;
  const { status, expose } = error as { status?: unknown; expose?: unknown };
  return typeof status === 'number' && status >= 400 && status < 500 && expose === true;
}

/** `id` lo asigna pino-http (ver LoggerModule) y también se devuelve en `x-request-id`. */
function requestIdOf(request: Request): string {
  const id: unknown = (request as Request & { id?: unknown }).id;
  return typeof id === 'string' || typeof id === 'number' ? String(id) : '';
}

/**
 * Filtro global: todo error sale con el formato uniforme `ApiErrorResponse`.
 * Nunca devuelve stack, SQL ni mensajes de terceros; los 5xx se registran completos en el log.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const body = this.toBody(exception, requestIdOf(request));

    if (body.statusCode >= 500) {
      this.logger.error(
        { err: exception, requestId: body.requestId },
        `Error no controlado en ${request.method} ${request.url}`,
      );
    }

    if (!response.headersSent) {
      response.status(body.statusCode).json(body);
    }
  }

  private toBody(exception: unknown, requestId: string): ApiErrorResponse {
    if (exception instanceof DomainError) {
      return {
        statusCode: exception.httpStatus,
        code: exception.code,
        message: exception.message,
        requestId,
        ...(exception.details ? { details: [...exception.details] } : {}),
      };
    }

    let statusCode: number = HttpStatus.INTERNAL_SERVER_ERROR;
    if (exception instanceof ThrottlerException) {
      statusCode = HttpStatus.TOO_MANY_REQUESTS;
    } else if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
    } else if (isClientHttpError(exception)) {
      statusCode = exception.status;
    }

    const { code, message } =
      DEFAULT_ERRORS[statusCode] ??
      (statusCode >= 500
        ? INTERNAL_ERROR
        : { code: 'HTTP_ERROR', message: 'La solicitud no es válida' });
    return { statusCode, code, message, requestId };
  }
}
