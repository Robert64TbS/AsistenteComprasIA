import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module';
import { CatalogController } from './catalog.controller';
import { ProductCatalogService } from './product-catalog.service';

@Module({
  imports: [IntegrationsModule],
  controllers: [CatalogController],
  providers: [ProductCatalogService],
  exports: [ProductCatalogService],
})
export class ProductCatalogModule {}
