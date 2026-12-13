import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CreateConversationRequestSchema,
  UpdateCriteriaRequestSchema,
  type ConversationDetail,
  type ConversationSummary,
  type CreateConversationRequest,
  type SearchCriteriaPatch,
} from '@asistente-compras/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../infrastructure/auth/access-token.service';
import { AuthGuard, CurrentUser } from '../../infrastructure/auth/auth.guards';
import { ConversationsService } from './conversations.service';

/** El chat exige sesión (D3): todas las rutas van con `AuthGuard`. */
@UseGuards(AuthGuard)
@Controller('conversations')
export class ConversationsController {
  constructor(private readonly conversations: ConversationsService) {}

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(CreateConversationRequestSchema)) body: CreateConversationRequest,
  ): Promise<ConversationSummary> {
    return this.conversations.create(user.id, body.title);
  }

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<ConversationSummary[]> {
    return this.conversations.list(user.id);
  }

  @Get(':id')
  detail(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ConversationDetail> {
    return this.conversations.getDetail(user.id, id);
  }

  /** Edición de filtros desde los chips de la UI. No llama a la IA. */
  @Patch(':id/criteria')
  updateCriteria(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateCriteriaRequestSchema)) patch: SearchCriteriaPatch,
  ): Promise<ConversationSummary> {
    return this.conversations.updateCriteriaByUser(user.id, id, patch);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  archive(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.conversations.archive(user.id, id);
  }
}
