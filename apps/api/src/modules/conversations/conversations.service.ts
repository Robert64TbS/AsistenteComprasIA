import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AssistantTurnSchema,
  mergeCriteria,
  OfferSummarySchema,
  SearchCriteriaSchema,
  type ConversationDetail,
  type ConversationMessage,
  type ConversationSummary,
  type OfferSummary,
  type SearchCriteria,
  type SearchCriteriaPatch,
} from '@asistente-compras/shared';
import { z } from 'zod';
import { DomainError } from '../../common/errors/domain-error';
import type {
  Conversation,
  Message,
  MessageRole,
  Prisma,
} from '../../infrastructure/prisma/generated/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  CRITERIA_EDIT_TOOL_NAME,
  MAX_CONVERSATION_OFFERS,
  OFFER_TOOL_NAMES,
} from './conversations.constants';

export const CONVERSATION_NOT_FOUND = 'CONVERSATION_NOT_FOUND';
export const CONVERSATION_ARCHIVED = 'CONVERSATION_ARCHIVED';

const TITLE_MAX_LENGTH = 60;
const ToolOffersSchema = z.object({ offers: z.array(OfferSummarySchema) });

export interface NewMessage {
  role: MessageRole;
  content: string;
  structured?: Prisma.InputJsonValue | undefined;
  toolName?: string | undefined;
}

/** Historial que el orquestador manda al modelo: solo turnos de usuario y asistente. */
export interface HistoryMessage {
  role: 'USER' | 'ASSISTANT';
  content: string;
  structured: unknown;
}

/**
 * Conversaciones del chat (siempre de un usuario con sesión, D3). Un usuario solo ve las suyas:
 * una conversación ajena responde 404, igual que una inexistente, para no revelar IDs.
 */
@Injectable()
export class ConversationsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, title?: string): Promise<ConversationSummary> {
    const conversation = await this.prisma.conversation.create({
      data: { userId, title: title ?? null },
    });
    return toSummary(conversation);
  }

  async list(userId: string): Promise<ConversationSummary[]> {
    const rows = await this.prisma.conversation.findMany({
      where: { userId, status: 'ACTIVE' },
      orderBy: { updatedAt: 'desc' },
      take: 50,
    });
    return rows.map(toSummary);
  }

  async getOwned(userId: string, id: string): Promise<Conversation> {
    const conversation = await this.prisma.conversation.findFirst({ where: { id, userId } });
    if (!conversation) {
      throw new DomainError(
        CONVERSATION_NOT_FOUND,
        'La conversación no existe',
        HttpStatus.NOT_FOUND,
      );
    }
    return conversation;
  }

  /** Como `getOwned`, pero además exige que siga activa (para escribir en ella). */
  async getWritable(userId: string, id: string): Promise<Conversation> {
    const conversation = await this.getOwned(userId, id);
    if (conversation.status !== 'ACTIVE') {
      throw new DomainError(
        CONVERSATION_ARCHIVED,
        'La conversación está archivada',
        HttpStatus.CONFLICT,
      );
    }
    return conversation;
  }

  async getDetail(userId: string, id: string): Promise<ConversationDetail> {
    const conversation = await this.getOwned(userId, id);
    const messages = await this.prisma.message.findMany({
      where: { conversationId: id, role: { in: ['USER', 'ASSISTANT'] } },
      orderBy: { createdAt: 'asc' },
    });
    return {
      ...toSummary(conversation),
      messages: messages.map(toConversationMessage),
      offers: await this.knownOffers(id),
    };
  }

  async archive(userId: string, id: string): Promise<void> {
    await this.getOwned(userId, id);
    await this.prisma.conversation.update({ where: { id }, data: { status: 'ARCHIVED' } });
  }

  /** Edición de filtros desde la UI: fusiona, deja constancia interna y no gasta IA. */
  async updateCriteriaByUser(
    userId: string,
    id: string,
    patch: SearchCriteriaPatch,
  ): Promise<ConversationSummary> {
    const conversation = await this.getWritable(userId, id);
    const criteria = mergeCriteria(readCriteria(conversation), patch);
    const [updated] = await this.prisma.$transaction([
      this.prisma.conversation.update({
        where: { id },
        data: { criteria: criteria },
      }),
      this.prisma.message.create({
        data: {
          conversationId: id,
          role: 'TOOL',
          toolName: CRITERIA_EDIT_TOOL_NAME,
          content: 'Criterios actualizados por el usuario',
          structured: { patch, criteria },
        },
      }),
    ]);
    return toSummary(updated);
  }

  /** Fusión pedida por el asistente (tool `update_criteria` o `criteriaUpdate` del turno). */
  async applyCriteriaPatch(id: string, patch: SearchCriteriaPatch): Promise<SearchCriteria> {
    const conversation = await this.prisma.conversation.findUniqueOrThrow({ where: { id } });
    const criteria = mergeCriteria(readCriteria(conversation), patch);
    await this.prisma.conversation.update({
      where: { id },
      data: { criteria: criteria },
    });
    return criteria;
  }

  async getCriteria(id: string): Promise<SearchCriteria> {
    return readCriteria(await this.prisma.conversation.findUniqueOrThrow({ where: { id } }));
  }

  async appendMessage(conversationId: string, message: NewMessage): Promise<ConversationMessage> {
    const [created] = await this.prisma.$transaction([
      this.prisma.message.create({
        data: {
          conversationId,
          role: message.role,
          content: message.content,
          toolName: message.toolName ?? null,
          ...(message.structured === undefined ? {} : { structured: message.structured }),
        },
      }),
      // Sube la conversación al principio de la lista.
      this.prisma.conversation.update({
        where: { id: conversationId },
        data: { updatedAt: new Date() },
      }),
    ]);
    return toConversationMessage(created);
  }

  /** Pone como título el inicio del primer mensaje (sin gastar IA) si aún no tiene. */
  async setTitleIfMissing(conversation: Conversation, firstMessage: string): Promise<void> {
    if (conversation.title) return;
    const clean = firstMessage.replace(/\s+/g, ' ').trim();
    const title =
      clean.length > TITLE_MAX_LENGTH
        ? `${clean.slice(0, TITLE_MAX_LENGTH - 1).trimEnd()}…`
        : clean;
    await this.prisma.conversation.update({ where: { id: conversation.id }, data: { title } });
  }

  /** Últimos `limit` mensajes de usuario y asistente, en orden cronológico. */
  async recentHistory(conversationId: string, limit: number): Promise<HistoryMessage[]> {
    const rows = await this.prisma.message.findMany({
      where: { conversationId, role: { in: ['USER', 'ASSISTANT'] } },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.reverse().map((row) => ({
      role: row.role === 'USER' ? 'USER' : 'ASSISTANT',
      content: row.content,
      structured: row.structured,
    }));
  }

  /**
   * Ofertas que las tools devolvieron en esta conversación (la más reciente de cada ID). El
   * `GroundingGuard` solo deja citar estas, y la UI las usa para pintar tarjetas al recargar.
   */
  async knownOffers(conversationId: string): Promise<OfferSummary[]> {
    const rows = await this.prisma.message.findMany({
      where: { conversationId, role: 'TOOL', toolName: { in: [...OFFER_TOOL_NAMES] } },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { structured: true },
    });
    const byId = new Map<string, OfferSummary>();
    for (const row of rows) {
      const parsed = ToolOffersSchema.safeParse(row.structured);
      if (!parsed.success) continue;
      for (const offer of parsed.data.offers) {
        if (!byId.has(offer.id)) byId.set(offer.id, offer);
        if (byId.size >= MAX_CONVERSATION_OFFERS) return [...byId.values()];
      }
    }
    return [...byId.values()];
  }
}

export function readCriteria(conversation: Pick<Conversation, 'criteria'>): SearchCriteria {
  const parsed = SearchCriteriaSchema.safeParse(conversation.criteria ?? {});
  return parsed.success ? parsed.data : {};
}

function toSummary(conversation: Conversation): ConversationSummary {
  return {
    id: conversation.id,
    title: conversation.title,
    status: conversation.status === 'ACTIVE' ? 'active' : 'archived',
    criteria: readCriteria(conversation),
    createdAt: conversation.createdAt.toISOString(),
    updatedAt: conversation.updatedAt.toISOString(),
  };
}

function toConversationMessage(message: Message): ConversationMessage {
  const turn =
    message.role === 'ASSISTANT' ? AssistantTurnSchema.safeParse(message.structured) : null;
  return {
    id: message.id,
    role: message.role === 'USER' ? 'user' : 'assistant',
    content: message.content,
    turn: turn?.success ? turn.data : null,
    createdAt: message.createdAt.toISOString(),
  };
}
