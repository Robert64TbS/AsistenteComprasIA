import {
  createParamDecorator,
  HttpStatus,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';
import { DomainError } from '../../common/errors/domain-error';
import { AccessTokenService, type AuthUser } from './access-token.service';

type RequestWithUser = Request & { user?: AuthUser | undefined };

function bearerToken(request: Request): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : null;
}

/** Exige un access token válido en `Authorization: Bearer`. 401 uniforme si falta o no vale. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly tokens: AccessTokenService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const token = bearerToken(request);
    if (!token) {
      throw new DomainError('UNAUTHORIZED', 'Necesitas iniciar sesión', HttpStatus.UNAUTHORIZED);
    }
    request.user = await this.tokens.verify(token);
    return true;
  }
}

/** Rutas anónimas que personalizan si hay sesión (catálogo, D3). Un token inválido se ignora. */
@Injectable()
export class OptionalAuthGuard implements CanActivate {
  constructor(private readonly tokens: AccessTokenService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const token = bearerToken(request);
    if (token) {
      request.user = await this.tokens.verify(token).catch(() => undefined);
    }
    return true;
  }
}

/** Solo administradores (después de `AuthGuard`). */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    if (request.user?.role !== 'ADMIN') {
      throw new DomainError('FORBIDDEN', 'No tienes permiso para hacer esto', HttpStatus.FORBIDDEN);
    }
    return true;
  }
}

/** `@CurrentUser() user: AuthUser` en rutas con `AuthGuard`; `AuthUser | undefined` con el opcional. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthUser | undefined =>
    context.switchToHttp().getRequest<RequestWithUser>().user,
);
