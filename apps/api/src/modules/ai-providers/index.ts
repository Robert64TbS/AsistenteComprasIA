// Fachada pública del módulo AI Providers.
export type {
  AIProvider,
  AiAssistantMessage,
  AiChatRequest,
  AiChatResponse,
  AiFinishReason,
  AiMessage,
  AiModelTier,
  AiProviderErrorCode,
  AiProviderName,
  AiToolCall,
  AiToolDefinition,
  AiToolResultMessage,
  AiUserMessage,
  JsonSchema,
} from './domain/ai-provider';
export { AiProviderError } from './domain/ai-provider';
export { FakeAIProvider, type FakeAiHandler, type FakeAiReply } from './internal/fake.provider';
export { toProviderJsonSchema } from './internal/json-schema';
export {
  AI_BUDGET_EXCEEDED,
  AiGatewayService,
  type AiCallContext,
  type AiPurpose,
} from './ai-gateway.service';
