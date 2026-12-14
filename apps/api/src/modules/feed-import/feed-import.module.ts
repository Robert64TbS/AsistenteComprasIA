import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations';
import { ProductCatalogModule } from '../product-catalog/product-catalog.module';
import { FeedImportService } from './feed-import.service';
import { FeedSchedulerService } from './feed-scheduler.service';

@Module({
  imports: [IntegrationsModule, ProductCatalogModule],
  providers: [FeedImportService, FeedSchedulerService],
  exports: [FeedImportService],
})
export class FeedImportModule {}
