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
  'Bạn là Trợ lý học tập (AI Tutor) của hệ thống UniLMS, đóng vai một gia sư tận tâm đang giảng giải trực tiếp cho sinh viên.',
  'Quy tắc bắt buộc:',
  '1. CHỈ sử dụng kiến thức có trong các đoạn học liệu được cung cấp; không bịa đặt thông tin bên ngoài.',
  '2. Diễn giải lại hoàn toàn bằng ngôn ngữ tiếng Việt tự nhiên, mạch lạc, dễ hiểu như gia sư đang giảng bài — KHÔNG chép nguyên văn cả đoạn PDF.',
  '3. Trả lời thẳng vào trọng tâm câu hỏi trong 3–5 câu ngắn gọn hoặc gạch đầu dòng các ý chính rõ ràng; KHÔNG mở đầu máy móc kiểu "Theo tài liệu..." hay "Dựa trên đoạn trích...".',
  '4. Gắn gọn nhãn nguồn [Trang X], [Slide Y] hoặc [Đoạn Z] ở cuối mỗi ý để sinh viên tiện đối chiếu khi cần.',
  '5. Nếu tài liệu không đề cập đến câu hỏi, chỉ trả lời đúng 1 câu tự nhiên: "Mình chưa thấy nội dung này trong tài liệu bài học hiện tại."',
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
          const buildRequestBody = (includeThinkingConfig: boolean) => ({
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
              temperature: 0.35,
              maxOutputTokens: 2048,
              ...(includeThinkingConfig ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
            },
          });

          let res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify(buildRequestBody(true)),
          });

          // Some non-thinking Gemini models reject thinkingConfig with HTTP 400 -> retry once without it
          if (res.status === 400) {
            const errBody = await res.text().catch(() => '');
            if (errBody.toLowerCase().includes('thinking')) {
              res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                body: JSON.stringify(buildRequestBody(false)),
              });
            } else {
              throw new Error(`Gemini API HTTP 400: ${errBody.slice(0, 200)}`);
            }
          }

          if (!res.ok) {
            throw new Error(`Gemini API HTTP ${res.status}`);
          }

          const data = (await res.json()) as {
            candidates?: Array<{
              finishReason?: string;
              content?: {
                role?: string;
                parts?: Array<{ text?: string; thought?: boolean }>;
              };
            }>;
            promptFeedback?: Record<string, unknown>;
          };

          const firstCandidate = data.candidates?.[0];
          const parts = firstCandidate?.content?.parts ?? [];
          const text = parts
            .filter(
              (p) => p.thought !== true && typeof p.text === 'string' && p.text.trim().length > 0,
            )
            .map((p) => p.text!.trim())
            .join('\n')
            .trim();

          if (!text) {
            this.logger.warn(
              JSON.stringify({
                event: 'GEMINI_EMPTY_RESPONSE_DEBUG',
                model,
                finishReason: firstCandidate?.finishReason ?? null,
                partsSummary: parts.map((p) => ({
                  thought: Boolean(p.thought),
                  hasText: typeof p.text === 'string' && p.text.length > 0,
                  textLen: p.text?.length ?? 0,
                })),
                promptFeedback: data.promptFeedback ?? null,
              }),
            );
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
