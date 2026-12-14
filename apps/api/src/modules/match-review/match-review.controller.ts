import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  MatchSuggestionQuerySchema,
  type GenerateSuggestionsResult,
  type MatchSuggestion,
} from '@asistente-compras/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../infrastructure/auth/access-token.service';
import { AdminGuard, AuthGuard, CurrentUser } from '../../infrastructure/auth/auth.guards';
import { MatchReviewService } from './match-review.service';

/** Revisión de sugerencias de matching. Solo administradores. */
@UseGuards(AuthGuard, AdminGuard)
@Controller('admin/match-suggestions')
export class MatchReviewController {
  constructor(private readonly review: MatchReviewService) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(MatchSuggestionQuerySchema))
    query: {
      status: MatchSuggestion['status'];
    },
  ): Promise<MatchSuggestion[]> {
    return this.review.list(query.status);
  }

  @Post('generate')
  generate(@CurrentUser() user: AuthUser): Promise<GenerateSuggestionsResult> {
    return this.review.generate(user.id);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.NO_CONTENT)
  approve(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.review.review(id, user.id, true);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.NO_CONTENT)
  reject(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.review.review(id, user.id, false);
  }
}
