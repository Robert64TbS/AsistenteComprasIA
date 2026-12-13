import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { DomainError } from '../../common/errors/domain-error';
import type { Env } from '../../config/env.schema';

/** Usuario autenticado tal como lo ven los controllers (`@CurrentUser()`). */
export interface AuthUser {
  id: string;
  email: string;
  role: 'USER' | 'ADMIN';
}

interface AccessTokenPayload {
  sub: string;
  email: string;
  role: AuthUser['role'];
}

export const INVALID_TOKEN = () =>
  new DomainError('INVALID_TOKEN', 'Tu sesión no es válida o expiró', HttpStatus.UNAUTHORIZED);

/**
 * Firma y verifica el access token (JWT HS256, vida corta). Vive en infrastructure para que
 * cualquier módulo pueda proteger rutas sin importar AuthModule (Auth depende de Users y Users
 * necesita el guard: así no hay ciclo).
 */
@Injectable()
export class AccessTokenService {
  readonly ttlSeconds: number;

  constructor(
    private readonly jwt: JwtService,
    config: ConfigService<Env, true>,
  ) {
    this.ttlSeconds = config.get('JWT_ACCESS_TTL_SECONDS', { infer: true });
  }

  sign(user: AuthUser): Promise<string> {
    const payload: AccessTokenPayload = { sub: user.id, email: user.email, role: user.role };
    return this.jwt.signAsync(payload, { expiresIn: this.ttlSeconds });
  }

  async verify(token: string): Promise<AuthUser> {
    try {
      const payload = await this.jwt.verifyAsync<Partial<AccessTokenPayload>>(token, {
        algorithms: ['HS256'],
      });
      if (
        typeof payload.sub !== 'string' ||
        typeof payload.email !== 'string' ||
        (payload.role !== 'USER' && payload.role !== 'ADMIN')
      ) {
        throw INVALID_TOKEN();
      }
      return { id: payload.sub, email: payload.email, role: payload.role };
    } catch {
      throw INVALID_TOKEN();
    }
  }
}
