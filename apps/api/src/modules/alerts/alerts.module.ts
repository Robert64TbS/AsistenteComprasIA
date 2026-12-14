import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations';
import { ProductCatalogModule } from '../product-catalog';
import { AlertsController, NotificationsController } from './alerts.controller';
import { AlertsRefreshService } from './alerts-refresh.service';
import { AlertsService } from './alerts.service';
import { NotificationsService } from './notifications.service';

/** Alertas de precio y avisos dentro de la app (Fase 11). */
@Module({
  imports: [IntegrationsModule, ProductCatalogModule],
  controllers: [AlertsController, NotificationsController],
  providers: [AlertsService, NotificationsService, AlertsRefreshService],
  exports: [AlertsService, AlertsRefreshService],
})
export class AlertsModule {}
