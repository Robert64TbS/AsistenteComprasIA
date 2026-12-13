import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import {
  UserPreferencesSchema,
  type UserPreferences,
  type UserProfile,
} from '@asistente-compras/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../infrastructure/auth/access-token.service';
import { AuthGuard, CurrentUser } from '../../infrastructure/auth/auth.guards';
import { UsersService } from './users.service';

@UseGuards(AuthGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  me(@CurrentUser() user: AuthUser): Promise<UserProfile> {
    return this.users.getProfile(user.id);
  }

  @Patch('me/preferences')
  updatePreferences(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(UserPreferencesSchema)) preferences: UserPreferences,
  ): Promise<UserProfile> {
    return this.users.updatePreferences(user.id, preferences);
  }
}
