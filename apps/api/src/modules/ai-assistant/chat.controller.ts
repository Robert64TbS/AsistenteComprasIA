import {
  Body,
  Controller,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  SendMessageRequestSchema,
  type ChatStreamEvent,
  type SendMessageRequest,
} from '@asistente-compras/shared';
import type { Response } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../infrastructure/auth/access-token.service';
import { AuthGuard, CurrentUser } from '../../infrastructure/auth/auth.guards';
import { AiGatewayService, AiProviderError } from '../ai-providers';
import { ConversationsService } from '../conversations/conversations.service';
import { AIOrchestratorService } from './ai-orchestrator.service';
import { TurnLock } from './internal/turn-lock';

const HEARTBEAT_MS = 15_000;
const UNAVAILABLE_MESSAGE =
  'El asistente no está disponible en este momento. Puedes seguir buscando en el catálogo.';

/**
 * `POST /conversations/:id/messages`: guarda el mensaje y responde por SSE (ARCHITECTURE A6).
 * Lo que puede fallar antes de empezar (sesión, conversación ajena, validación, presupuesto,
 * turno en curso) sale como error HTTP normal; lo que falla después, como evento `error`.
 */
@UseGuards(AuthGuard)
@Controller('conversations')
export class ChatController {
  private readonly logger = new Logger(ChatController.name);

  constructor(
    private readonly conversations: ConversationsService,
    private readonly gateway: AiGatewayService,
    private readonly orchestrator: AIOrchestratorService,
    private readonly lock: TurnLock,
  ) {}

  @Post(':id/messages')
  async sendMessage(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(SendMessageRequestSchema)) body: SendMessageRequest,
    @Res() res: Response,
  ): Promise<void> {
    const conversation = await this.conversations.getWritable(user.id, id);
    await this.gateway.assertWithinBudget(user.id);
    const release = await this.lock.acquire(id);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    // Nginx y otros proxies no deben acumular la respuesta.
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });
    const send = (event: ChatStreamEvent): void => {
      if (!res.writableEnded && !abort.signal.aborted) {
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      }
    };
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, HEARTBEAT_MS);

    try {
      await this.orchestrator.runTurn({
        userId: user.id,
        conversation,
        content: body.content,
        signal: abort.signal,
        emit: send,
      });
      send({ type: 'done' });
    } catch (error) {
      if (error instanceof AiProviderError && error.code === 'ABORTED') {
        this.logger.log({ conversationId: id }, 'El cliente cerró el chat a mitad de turno');
      } else {
        this.logger.error({ err: error, conversationId: id }, 'Fallo en el turno del chat');
        send({ type: 'error', code: 'AI_UNAVAILABLE', message: UNAVAILABLE_MESSAGE });
      }
    } finally {
      clearInterval(heartbeat);
      await release();
      if (!res.writableEnded) res.end();
    }
  }
}
