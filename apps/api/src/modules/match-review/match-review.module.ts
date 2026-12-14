import { Module } from '@nestjs/common';
import { AiProvidersModule } from '../ai-providers/ai-providers.module';
import { MatchReviewController } from './match-review.controller';
import { MatchReviewService } from './match-review.service';

/** Matching asistido por IA con revisión de un admin (Fase 11). */
@Module({
  imports: [AiProvidersModule],
  controllers: [MatchReviewController],
  providers: [MatchReviewService],
})
export class MatchReviewModule {}
