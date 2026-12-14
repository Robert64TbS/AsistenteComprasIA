import { Injectable } from '@nestjs/common';
import type { AppNotification, NotificationList } from '@asistente-compras/shared';
import type { NotificationType, Prisma } from '../../infrastructure/prisma/generated/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

const PAGE_SIZE = 30;

export interface NewNotification {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  offerId?: string | null;
}

/** Avisos dentro de la app. No hay correo ni push todavía (DECISIONES Fase 11). */
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(tx: Prisma.TransactionClient, data: NewNotification): Promise<void> {
    await tx.notification.create({ data: { ...data, offerId: data.offerId ?? null } });
  }

  async list(userId: string): Promise<NotificationList> {
    const [rows, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: PAGE_SIZE,
      }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    const items: AppNotification[] = rows.map((row) => ({
      id: row.id,
      type: 'price_alert',
      title: row.title,
      body: row.body,
      offerId: row.offerId,
      read: row.readAt !== null,
      createdAt: row.createdAt.toISOString(),
    }));
    return { items, unread };
  }

  /** Marca leídas todas las del usuario (o una, si se pasa el id). */
  async markRead(userId: string, id?: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { userId, readAt: null, ...(id ? { id } : {}) },
      data: { readAt: new Date() },
    });
  }
}
