import { Body, Controller, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import {
  LoginRequestSchema,
  RegisterRequestSchema,
  type AuthResponse,
  type LoginRequest,
  type RegisterRequest,
} from '@asistente-compras/shared';
import type { CookieOptions, Request, Response } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { Env } from '../../config/env.schema';
import { API_PREFIX } from '../../setup-app.constants';
import { AuthService, type AuthSession } from './auth.service';
import { INVALID_REFRESH } from './internal/refresh-tokens';

export const REFRESH_COOKIE = 'refresh_token';

/** Auth es el blanco típico de fuerza bruta: límite más estricto que el global. */
const AUTH_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

@Throttle(AUTH_THROTTLE)
@Controller('auth')
export class AuthController {
  private readonly cookieBase: CookieOptions;

  constructor(
    private readonly auth: AuthService,
    config: ConfigService<Env, true>,
  ) {
    const env = config.get('NODE_ENV', { infer: true });
    const secure = config.get('COOKIE_SECURE', { infer: true }) ?? env === 'production';
    this.cookieBase = {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      // Solo viaja a /auth: el resto de rutas nunca recibe el refresh token.
      path: `/${API_PREFIX}/auth`,
    };
  }

  @Post('register')
  async register(
    @Body(new ZodValidationPipe(RegisterRequestSchema)) body: RegisterRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    return this.withCookie(res, await this.auth.register(body));
  }

  @HttpCode(HttpStatus.OK)
  @Post('login')
  async login(
    @Body(new ZodValidationPipe(LoginRequestSchema)) body: LoginRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    return this.withCookie(res, await this.auth.login(body));
  }

  @HttpCode(HttpStatus.OK)
  @Post('refresh')
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    const token = this.readCookie(req);
    if (!token) throw INVALID_REFRESH();
    try {
      return this.withCookie(res, await this.auth.refresh(token));
    } catch (error) {
      res.clearCookie(REFRESH_COOKIE, this.cookieBase);
      throw error;
    }
  }

  @HttpCode(HttpStatus.NO_CONTENT)
  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const token = this.readCookie(req);
    if (token) await this.auth.logout(token);
    res.clearCookie(REFRESH_COOKIE, this.cookieBase);
  }

  private readCookie(req: Request): string | null {
    const cookies = req.cookies as Record<string, unknown> | undefined;
    const value = cookies?.[REFRESH_COOKIE];
    return typeof value === 'string' && value.length > 0 ? value : null;
  }

  private withCookie(res: Response, session: AuthSession): AuthResponse {
    res.cookie(REFRESH_COOKIE, session.refresh.token, {
      ...this.cookieBase,
      expires: session.refresh.expiresAt,
    });
    return session.response;
  }
}
