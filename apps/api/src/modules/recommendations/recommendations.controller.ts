import { Controller, Get, UseGuards } from '@nestjs/common';
import type { Recommendation } from '@asistente-compras/shared';
import type { AuthUser } from '../../infrastructure/auth/access-token.service';
import { AuthGuard, CurrentUser } from '../../infrastructure/auth/auth.guards';
import { RecommendationsService } from './recommendations.service';

@UseGuards(AuthGuard)
@Controller('recommendations')
export class RecommendationsController {
  constructor(private readonly recommendations: RecommendationsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<Recommendation[]> {
    return this.recommendations.forUser(user.id);
  }
}
