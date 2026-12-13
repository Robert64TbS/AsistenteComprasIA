import type { Env } from '../../config/env.schema';
import type { AIProvider } from './domain/ai-provider';
import { AnthropicProvider } from './internal/anthropic.provider';
import { FakeAIProvider } from './internal/fake.provider';
import { OpenAIProvider } from './internal/openai.provider';

type AiEnv = Pick<
  Env,
  | 'AI_PROVIDER'
  | 'OPENAI_API_KEY'
  | 'OPENAI_MODEL'
  | 'OPENAI_MODEL_CHEAP'
  | 'ANTHROPIC_API_KEY'
  | 'ANTHROPIC_MODEL'
  | 'ANTHROPIC_MODEL_CHEAP'
  | 'AI_EFFORT'
  | 'AI_REQUEST_TIMEOUT_MS'
>;

/**
 * Crea el proveedor según `AI_PROVIDER`. Las claves ya se validaron al arrancar
 * (env.schema.ts); aquí solo se comprueba por si se llama con otra configuración.
 */
export function createAiProvider(env: AiEnv): AIProvider {
  switch (env.AI_PROVIDER) {
    case 'anthropic':
      if (!env.ANTHROPIC_API_KEY || !env.ANTHROPIC_MODEL) {
        throw new Error('ANTHROPIC_API_KEY y ANTHROPIC_MODEL son obligatorias');
      }
      return new AnthropicProvider({
        apiKey: env.ANTHROPIC_API_KEY,
        model: env.ANTHROPIC_MODEL,
        cheapModel: env.ANTHROPIC_MODEL_CHEAP,
        timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
        effort: env.AI_EFFORT,
      });
    case 'openai':
      if (!env.OPENAI_API_KEY || !env.OPENAI_MODEL) {
        throw new Error('OPENAI_API_KEY y OPENAI_MODEL son obligatorias');
      }
      return new OpenAIProvider({
        apiKey: env.OPENAI_API_KEY,
        model: env.OPENAI_MODEL,
        cheapModel: env.OPENAI_MODEL_CHEAP,
        timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
        effort: env.AI_EFFORT,
      });
    case 'fake':
      return new FakeAIProvider();
  }
}
