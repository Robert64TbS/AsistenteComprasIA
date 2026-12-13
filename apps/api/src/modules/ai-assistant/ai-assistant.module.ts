import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { AI_PROVIDER } from '../ai-providers/ai-providers.constants';
import { AiProvidersModule } from '../ai-providers/ai-providers.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { PriceComparisonModule } from '../price-comparison/price-comparison.module';
import { ProductSearchModule } from '../product-search/product-search.module';
import { FakeAIProvider, type AIProvider } from '../ai-providers';
import { AIOrchestratorService } from './ai-orchestrator.service';
import { ChatController } from './chat.controller';
import { AssistantTools } from './internal/assistant-tools';
import { createDemoAssistant } from './internal/demo-assistant';
import { TurnLock } from './internal/turn-lock';

@Module({
  imports: [AiProvidersModule, ConversationsModule, ProductSearchModule, PriceComparisonModule],
  controllers: [ChatController],
  providers: [AIOrchestratorService, AssistantTools, TurnLock],
})
export class AiAssistantModule implements OnModuleInit {
  constructor(@Inject(AI_PROVIDER) private readonly provider: AIProvider) {}

  /** Con `AI_PROVIDER=fake` el chat funciona sin claves con un guion de reglas (modo demo). */
  onModuleInit(): void {
    if (this.provider instanceof FakeAIProvider) {
      this.provider.useHandler(createDemoAssistant());
    }
  }
}
