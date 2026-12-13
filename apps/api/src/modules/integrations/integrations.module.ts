import { Module } from '@nestjs/common';
import { DemoStoreProvider } from './connectors/demo/demo-store.provider';
import { UnavailableStoreProvider } from './connectors/unavailable/unavailable-store.provider';
import type { StoreProvider } from './domain/store-provider';
import { STORE_PROVIDERS } from './integrations.constants';
import { StoreProviderRegistry } from './store-provider.registry';

@Module({
  providers: [
    {
      provide: STORE_PROVIDERS,
      useFactory: (): StoreProvider[] => [
        new DemoStoreProvider(),
        new UnavailableStoreProvider('falabella_pe'),
        new UnavailableStoreProvider('sodimac_pe'),
      ],
    },
    StoreProviderRegistry,
  ],
  exports: [StoreProviderRegistry],
})
export class IntegrationsModule {}
