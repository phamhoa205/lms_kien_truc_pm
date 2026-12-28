import { Injectable } from '@nestjs/common';
import {
  AiAnswerRequest,
  AiAnswerResponse,
  IAiProviderAdapter,
} from './ai-provider.interface';

/**
 * Local Extractive Fallback Adapter:
 * Synthesizes a clean Vietnamese answer directly from retrieved lesson chunks with source citations
 * whenever AI_PROVIDER=mock, AI_API_KEY is missing, timeout occurs, or CircuitBreaker is OPEN.
 */
@Injectable()
export class ExtractiveFallbackAdapter implements IAiProviderAdapter {
  public async generateAnswer(input: AiAnswerRequest): Promise<AiAnswerResponse> {
    if (!input.chunks || input.chunks.length === 0) {
      return {
        answer: `Tài liệu bài học "${input.lessonTitle}" hiện chưa có đoạn nội dung phù hợp để trả lời câu hỏi này. Bạn vui lòng đối chiếu lại học liệu gốc hoặc đặt câu hỏi cụ thể hơn.`,
        provider: 'extractive-fallback',
        model: 'local-extractive-v1',
        fallbackUsed: true,
      };
    }

    const lines: string[] = [
      `Dựa trên các đoạn học liệu liên quan nhất trong bài "${input.lessonTitle}":`,
      '',
    ];

    const topChunks = input.chunks.slice(0, 4);
    for (const chunk of topChunks) {
      const compact = chunk.snippet.replace(/\s+/g, ' ').trim();
      const excerpt = compact.length > 260 ? `${compact.slice(0, 257)}...` : compact;
      lines.push(`• [${chunk.sourceLabel}] ${excerpt}`);
    }

    lines.push(
      '',
      'Ghi chú: Câu trả lời đang được tổng hợp ở chế độ trích xuất cục bộ (không gọi LLM ngoài).',
    );

    return {
      answer: lines.join('\n'),
      provider: 'extractive-fallback',
      model: 'local-extractive-v1',
      fallbackUsed: true,
    };
  }
}
