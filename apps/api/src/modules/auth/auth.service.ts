import { HttpStatus, Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import type {
  AuthResponse,
  LoginRequest,
  RegisterRequest,
  UserProfile,
} from '@asistente-compras/shared';
import { DomainError } from '../../common/errors/domain-error';
import { AccessTokenService } from '../../infrastructure/auth/access-token.service';
import { toUserProfile, UsersService } from '../users/users.service';
import { RefreshTokens, type IssuedRefreshToken } from './internal/refresh-tokens';

/** Resultado de una autenticación: el body para el cliente y el refresh token para la cookie. */
export interface AuthSession {
  response: AuthResponse;
  refresh: IssuedRefreshToken;
}

const INVALID_CREDENTIALS = () =>
  new DomainError(
    'INVALID_CREDENTIALS',
    'Correo o contraseña incorrectos',
    HttpStatus.UNAUTHORIZED,
  );

// Hash de una contraseña aleatoria: login con un correo inexistente tarda lo mismo que con uno
// existente, para no revelar qué correos están registrados.
const DUMMY_HASH = hash('dummy-password-for-timing-equalization');

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly accessTokens: AccessTokenService,
    private readonly refreshTokens: RefreshTokens,
  ) {}

  async register(input: RegisterRequest): Promise<AuthSession> {
    const passwordHash = await hash(input.password);
    const user = await this.users.create({
      email: input.email,
      passwordHash,
      ...(input.name ? { name: input.name } : {}),
    });
    return this.openSession(toUserProfile(user));
  }

  async login(input: LoginRequest): Promise<AuthSession> {
    const credentials = await this.users.findCredentialsByEmail(input.email);
    const valid = await verify(credentials?.passwordHash ?? (await DUMMY_HASH), input.password);
    if (!credentials || !valid) throw INVALID_CREDENTIALS();
    return this.openSession(await this.users.getProfile(credentials.id));
  }

  async refresh(refreshToken: string): Promise<AuthSession> {
    const { userId, next } = await this.refreshTokens.rotate(refreshToken);
    const profile = await this.users.getProfile(userId);
    return { response: await this.authResponse(profile), refresh: next };
  }

  logout(refreshToken: string): Promise<void> {
    return this.refreshTokens.revoke(refreshToken);
  }

  private async openSession(profile: UserProfile): Promise<AuthSession> {
    const refresh = await this.refreshTokens.issue(profile.id);
    return { response: await this.authResponse(profile), refresh };
  }

  private async authResponse(profile: UserProfile): Promise<AuthResponse> {
    const accessToken = await this.accessTokens.sign({
      id: profile.id,
      email: profile.email,
      role: profile.role,
    });
    return { accessToken, expiresIn: this.accessTokens.ttlSeconds, user: profile };
  }
}
