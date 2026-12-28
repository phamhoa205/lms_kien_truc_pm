import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CircuitBreaker, CircuitBreakerOpenError } from '../resilience';
import {
  AiAnswerRequest,
  AiAnswerResponse,
  IAiProviderAdapter,
} from './ai-provider.interface';
import { ExtractiveFallbackAdapter } from './extractive-fallback.adapter';

const SYSTEM_PROMPT = [
  'Bạn là Trợ lý học tập (AI Tutor) của hệ thống quản lý học tập đại học UniLMS.',
  'Quy tắc bắt buộc:',
  '1. CHỈ trả lời dựa trên các đoạn học liệu được cung cấp bên dưới. Không bịa đặt thông tin ngoài tài liệu.',
  '2. Trả lời bằng tiếng Việt ngắn gọn, rõ ràng, dễ hiểu cho sinh viên đại học.',
  '3. Luôn trích dẫn đúng nhãn nguồn như [Trang X], [Slide Y] hoặc [Đoạn Z] ngay trong câu trả lời.',
  '4. Nếu các đoạn học liệu không đề cập đến câu hỏi, hãy nói rõ: "Tài liệu bài học hiện tại chưa nêu nội dung này."',
].join('\n');

@Injectable()
export class GeminiAiAdapter implements IAiProviderAdapter {
  private readonly logger = new Logger(GeminiAiAdapter.name);
  private readonly circuitBreaker = new CircuitBreaker('gemini-ai-adapter', {
    failureThreshold: 3,
    resetTimeoutMs: 30_000,
  });

  constructor(
    private readonly fallbackAdapter: ExtractiveFallbackAdapter,
    @Optional() private readonly config?: ConfigService,
  ) {}

  public getConfiguredProvider(): string {
    const provider = (
      this.config?.get<string>('AI_PROVIDER') ??
      process.env.AI_PROVIDER ??
      'gemini'
    )
      .trim()
      .toLowerCase();
    const apiKey = (
      this.config?.get<string>('AI_API_KEY') ??
      process.env.AI_API_KEY ??
      ''
    ).trim();
    if (provider === 'mock' || !apiKey) {
      return 'extractive-fallback';
    }
    return provider;
  }

  public async generateAnswer(input: AiAnswerRequest): Promise<AiAnswerResponse> {
    const provider = (
      this.config?.get<string>('AI_PROVIDER') ??
      process.env.AI_PROVIDER ??
      'gemini'
    )
      .trim()
      .toLowerCase();
    const apiKey = (
      this.config?.get<string>('AI_API_KEY') ??
      process.env.AI_API_KEY ??
      ''
    ).trim();
    const model = (
      this.config?.get<string>('AI_MODEL') ??
      process.env.AI_MODEL ??
      'gemini-2.0-flash'
    ).trim();
    const timeoutMs =
      input.timeoutMs ??
      Number(this.config?.get<string>('AI_TIMEOUT_MS') ?? process.env.AI_TIMEOUT_MS ?? 15_000);

    if (provider === 'mock' || !apiKey || input.chunks.length === 0) {
      return this.fallbackAdapter.generateAnswer(input);
    }

    try {
      const answerText = await this.circuitBreaker.execute(async () => {
        const contextText = input.chunks
          .map((c) => `[${c.sourceLabel}]\n${c.snippet}`)
          .join('\n\n---\n\n');

        const userPrompt = [
          `Tiêu đề bài học: ${input.lessonTitle}`,
          '',
          'Các đoạn trích từ học liệu:',
          contextText,
          '',
          `Câu hỏi của sinh viên: ${input.question}`,
        ].join('\n');

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              systemInstruction: {
                parts: [{ text: SYSTEM_PROMPT }],
              },
              contents: [
                {
                  role: 'user',
                  parts: [{ text: userPrompt }],
                },
              ],
              generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 768,
              },
            }),
          });

          if (!res.ok) {
            throw new Error(`Gemini API HTTP ${res.status}`);
          }

          const data = (await res.json()) as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string }> };
            }>;
          };

          const text = data.candidates?.[0]?.content?.parts
            ?.map((p) => p.text ?? '')
            .join('')
            .trim();

          if (!text) {
            throw new Error('Gemini API returned empty answer.');
          }
          return text;
        } finally {
          clearTimeout(timer);
        }
      });

      return {
        answer: answerText,
        provider: 'gemini',
        model,
        fallbackUsed: false,
      };
    } catch (err) {
      const reason =
        err instanceof CircuitBreakerOpenError
          ? 'CircuitBreaker OPEN'
          : (err as Error).name === 'AbortError'
            ? `Timeout after ${timeoutMs}ms`
            : (err as Error).message;
      this.logger.warn(
        JSON.stringify({
          event: 'AI_PROVIDER_FALLBACK',
          provider,
          model,
          reason,
        }),
      );
      return this.fallbackAdapter.generateAnswer(input);
    }
  }
}
