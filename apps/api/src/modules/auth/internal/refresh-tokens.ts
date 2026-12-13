import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DomainError } from '../../../common/errors/domain-error';
import type { Env } from '../../../config/env.schema';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';

const DAY_MS = 24 * 60 * 60 * 1000;

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export const INVALID_REFRESH = () =>
  new DomainError(
    'INVALID_REFRESH_TOKEN',
    'Tu sesión expiró, vuelve a iniciar sesión',
    HttpStatus.UNAUTHORIZED,
  );

export interface IssuedRefreshToken {
  token: string;
  expiresAt: Date;
}

/**
 * Refresh tokens opacos con rotación (DEVELOPMENT_GUIDELINES.md §5). Cada login abre una
 * familia; cada refresh revoca el token usado y emite otro de la misma familia. Si llega un
 * token ya rotado, alguien lo copió: se revoca la familia entera y ambos tienen que reloguearse.
 * Solo se guarda el sha256 del token (DATABASE_DESIGN.md §3).
 */
@Injectable()
export class RefreshTokens {
  private readonly logger = new Logger(RefreshTokens.name);
  private readonly ttlMs: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.ttlMs = config.get('REFRESH_TOKEN_TTL_DAYS', { infer: true }) * DAY_MS;
  }

  issue(userId: string, familyId: string = randomUUID()): Promise<IssuedRefreshToken> {
    return this.create(userId, familyId);
  }

  /** Consume el token y devuelve el usuario y un token nuevo de la misma familia. */
  async rotate(token: string): Promise<{ userId: string; next: IssuedRefreshToken }> {
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashRefreshToken(token) },
    });
    if (!record) throw INVALID_REFRESH();

    if (record.revokedAt) {
      await this.revokeFamily(record.familyId);
      this.logger.warn(
        { userId: record.userId, familyId: record.familyId },
        'Refresh token reutilizado: se revoca toda la familia',
      );
      throw INVALID_REFRESH();
    }
    if (record.expiresAt.getTime() <= Date.now()) throw INVALID_REFRESH();

    // Consumo atómico: si dos peticiones usan el mismo token a la vez, solo una gana y la otra
    // cuenta como reutilización.
    const consumed = await this.prisma.refreshToken.updateMany({
      where: { id: record.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (consumed.count === 0) {
      await this.revokeFamily(record.familyId);
      throw INVALID_REFRESH();
    }

    return { userId: record.userId, next: await this.create(record.userId, record.familyId) };
  }

  /** Cierra la sesión del token (toda su familia). Un token desconocido no es error. */
  async revoke(token: string): Promise<void> {
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashRefreshToken(token) },
      select: { familyId: true },
    });
    if (record) await this.revokeFamily(record.familyId);
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async create(userId: string, familyId: string): Promise<IssuedRefreshToken> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.ttlMs);
    await this.prisma.refreshToken.create({
      data: { userId, familyId, tokenHash: hashRefreshToken(token), expiresAt },
    });
    return { token, expiresAt };
  }
}
