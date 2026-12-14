import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  PriceAlertInputSchema,
  type NotificationList,
  type PriceAlert,
  type PriceAlertInput,
} from '@asistente-compras/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../infrastructure/auth/access-token.service';
import { AuthGuard, CurrentUser } from '../../infrastructure/auth/auth.guards';
import { AlertsService } from './alerts.service';
import { NotificationsService } from './notifications.service';

@UseGuards(AuthGuard)
@Controller('alerts')
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<PriceAlert[]> {
    return this.alerts.list(user.id);
  }

  @Put(':offerId')
  upsert(
    @CurrentUser() user: AuthUser,
    @Param('offerId', ParseUUIDPipe) offerId: string,
    @Body(new ZodValidationPipe(PriceAlertInputSchema)) body: PriceAlertInput,
  ): Promise<PriceAlert> {
    return this.alerts.upsert(user.id, offerId, body.targetPrice);
  }

  @Delete(':offerId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('offerId', ParseUUIDPipe) offerId: string,
  ): Promise<void> {
    return this.alerts.remove(user.id, offerId);
  }
}

@UseGuards(AuthGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<NotificationList> {
    return this.notifications.list(user.id);
  }

  @Post('read')
  @HttpCode(HttpStatus.NO_CONTENT)
  readAll(@CurrentUser() user: AuthUser): Promise<void> {
    return this.notifications.markRead(user.id);
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  readOne(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.notifications.markRead(user.id, id);
  }
}
