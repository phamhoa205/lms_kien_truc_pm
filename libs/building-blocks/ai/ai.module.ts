import { Global, Module } from '@nestjs/common';
import { AI_PROVIDER_ADAPTER_TOKEN } from './ai-provider.interface';
import { ExtractiveFallbackAdapter } from './extractive-fallback.adapter';
import { GeminiAiAdapter } from './gemini-ai.adapter';

@Global()
@Module({
  providers: [
    ExtractiveFallbackAdapter,
    GeminiAiAdapter,
    {
      provide: AI_PROVIDER_ADAPTER_TOKEN,
      useExisting: GeminiAiAdapter,
    },
  ],
  exports: [AI_PROVIDER_ADAPTER_TOKEN, GeminiAiAdapter, ExtractiveFallbackAdapter],
})
export class AiModule {}
