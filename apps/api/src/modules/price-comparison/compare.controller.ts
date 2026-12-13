import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  CompareRequestSchema,
  type CompareRequest,
  type Comparison,
} from '@asistente-compras/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PriceComparisonService } from './price-comparison.service';

/** Comparador público (D3: sin login). */
@Controller('compare')
export class CompareController {
  constructor(private readonly comparison: PriceComparisonService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async compare(
    @Body(new ZodValidationPipe(CompareRequestSchema)) body: CompareRequest,
  ): Promise<Comparison> {
    return this.comparison.compare(body);
  }
}
