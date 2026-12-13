import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema';
import { AiGatewayService } from './ai-gateway.service';
import { createAiProvider } from './ai-provider.factory';
import { AI_PROVIDER } from './ai-providers.constants';

@Module({
  providers: [
    {
      provide: AI_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        createAiProvider({
          AI_PROVIDER: config.get('AI_PROVIDER', { infer: true }),
          OPENAI_API_KEY: config.get('OPENAI_API_KEY', { infer: true }),
          OPENAI_MODEL: config.get('OPENAI_MODEL', { infer: true }),
          OPENAI_MODEL_CHEAP: config.get('OPENAI_MODEL_CHEAP', { infer: true }),
          ANTHROPIC_API_KEY: config.get('ANTHROPIC_API_KEY', { infer: true }),
          ANTHROPIC_MODEL: config.get('ANTHROPIC_MODEL', { infer: true }),
          ANTHROPIC_MODEL_CHEAP: config.get('ANTHROPIC_MODEL_CHEAP', { infer: true }),
          AI_EFFORT: config.get('AI_EFFORT', { infer: true }),
          AI_REQUEST_TIMEOUT_MS: config.get('AI_REQUEST_TIMEOUT_MS', { infer: true }),
        }),
    },
    AiGatewayService,
  ],
  exports: [AI_PROVIDER, AiGatewayService],
})
export class AiProvidersModule {}
