import { Module } from '@nestjs/common';
import { DemoStoreProvider } from './connectors/demo/demo-store.provider';
import { MercadoLibreStoreProvider } from './connectors/mercadolibre/mercadolibre-store.provider';
import { MercadoLibreClient } from './connectors/mercadolibre/mercadolibre.client';
import { UnavailableStoreProvider } from './connectors/unavailable/unavailable-store.provider';
import type { StoreProvider } from './domain/store-provider';
import { STORE_PROVIDERS } from './integrations.constants';
import { StoreProviderRegistry } from './store-provider.registry';

@Module({
  providers: [
    MercadoLibreClient,
    MercadoLibreStoreProvider,
    {
      provide: STORE_PROVIDERS,
      inject: [MercadoLibreStoreProvider],
      useFactory: (mercadoLibre: MercadoLibreStoreProvider): StoreProvider[] => [
        new DemoStoreProvider(),
        mercadoLibre,
        new UnavailableStoreProvider('falabella_pe'),
        new UnavailableStoreProvider('sodimac_pe'),
      ],
    },
    StoreProviderRegistry,
  ],
  exports: [StoreProviderRegistry],
})
export class IntegrationsModule {}
