export type {
  AvailabilityInfo,
  ProviderContext,
  ProviderHealth,
  ProviderSearchResult,
  StoreProvider,
} from './domain/store-provider';
export {
  ProviderError,
  ProviderUnavailableError,
  parseRetryAfter,
  type ProviderErrorKind,
} from './domain/provider-errors';
export { DEMO_STORE_CODE, FEED_CONFIGS, STORE_PROVIDERS } from './integrations.constants';
export { IntegrationsModule } from './integrations.module';
export {
  StoreProviderRegistry,
  type SearchPlan,
  type SearchTarget,
  type StoreInfo,
} from './store-provider.registry';
export { DEMO_ITEMS } from './connectors/demo/demo-fixtures';
export { demoItemToOffer } from './connectors/demo/demo-store.provider';
export { parseDelimited, type DelimitedTable } from './connectors/feed/delimited-parser';
export {
  mapFeedRow,
  REQUIRED_FEED_COLUMNS,
  type FeedRowResult,
} from './connectors/feed/feed-mapper';
export {
  feedLockKey,
  readFeedStatus,
  writeFeedStatus,
  type FeedImportStatus,
} from './connectors/feed/feed-status';
