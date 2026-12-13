import { HttpStatus, Injectable } from '@nestjs/common';
import {
  UserPreferencesSchema,
  type UserPreferences,
  type UserProfile,
} from '@asistente-compras/shared';
import { DomainError } from '../../common/errors/domain-error';
import { type User } from '../../infrastructure/prisma/generated/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

/** Datos que Auth necesita para verificar credenciales. Nunca salen de la API. */
export interface UserCredentials {
  id: string;
  email: string;
  role: User['role'];
  passwordHash: string;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002'
  );
}

export function toUserProfile(user: User): UserProfile {
  const preferences = UserPreferencesSchema.safeParse(user.preferences ?? {});
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    preferences: preferences.success ? preferences.data : {},
    createdAt: user.createdAt.toISOString(),
  };
}

/** Dueño de la tabla `User`. Auth y el resto de módulos leen usuarios a través de aquí. */
@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: { email: string; passwordHash: string; name?: string }): Promise<User> {
    try {
      return await this.prisma.user.create({
        data: { email: input.email, passwordHash: input.passwordHash, name: input.name ?? null },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DomainError(
          'EMAIL_ALREADY_REGISTERED',
          'Ya existe una cuenta con ese correo',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  async findCredentialsByEmail(email: string): Promise<UserCredentials | null> {
    return this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, role: true, passwordHash: true },
    });
  }

  async findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async getProfile(id: string): Promise<UserProfile> {
    const user = await this.findById(id);
    if (!user) {
      throw new DomainError('USER_NOT_FOUND', 'El usuario no existe', HttpStatus.NOT_FOUND);
    }
    return toUserProfile(user);
  }

  async updatePreferences(id: string, preferences: UserPreferences): Promise<UserProfile> {
    const user = await this.prisma.user.update({ where: { id }, data: { preferences } });
    return toUserProfile(user);
  }
}
