export const AI_PROVIDER_ADAPTER_TOKEN = Symbol('UNILMS_AI_PROVIDER_ADAPTER');

export interface AiContextChunk {
  sourceLabel: string;
  snippet: string;
}

export interface AiAnswerRequest {
  question: string;
  lessonTitle: string;
  chunks: AiContextChunk[];
  timeoutMs?: number;
}

export interface AiAnswerResponse {
  answer: string;
  provider: string;
  model: string;
  fallbackUsed: boolean;
}

/**
 * Adapter Pattern:
 * Decouples Course RAG / AI Tutor logic from external LLM providers (Gemini REST API, etc.).
 */
export interface IAiProviderAdapter {
  generateAnswer(input: AiAnswerRequest): Promise<AiAnswerResponse>;
}
