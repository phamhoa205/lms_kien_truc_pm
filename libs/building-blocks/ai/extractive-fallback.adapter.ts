import { Injectable } from '@nestjs/common';
import {
  AiAnswerRequest,
  AiAnswerResponse,
  IAiProviderAdapter,
} from './ai-provider.interface';

function stripDiacritics(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function tokenizeQuery(text: string): string[] {
  return stripDiacritics(text.toLowerCase())
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function splitCompleteSentences(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (!normalized) return [];
  return normalized
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 15);
}

function trimAtWordBoundary(text: string, maxLen = 300): string {
  if (text.length <= maxLen) return text;
  const slice = text.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace > Math.floor(maxLen * 0.6) ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[,;:\-\s]+$/, '')}...`;
}

/**
 * Local Extractive Fallback Adapter:
 * Synthesizes a concise 2-3 sentence Vietnamese answer directly from retrieved lesson chunks
 * with complete sentences (never cutting mid-word) and source citations.
 */
@Injectable()
export class ExtractiveFallbackAdapter implements IAiProviderAdapter {
  public async generateAnswer(input: AiAnswerRequest): Promise<AiAnswerResponse> {
    if (!input.chunks || input.chunks.length === 0) {
      return {
        answer: 'Tài liệu bài học hiện tại chưa đề cập nội dung này.',
        provider: 'extractive-fallback',
        model: 'local-extractive-v1',
        fallbackUsed: true,
      };
    }

    const queryTokens = tokenizeQuery(input.question);
    const candidates: Array<{
      sourceLabel: string;
      sentence: string;
      score: number;
      order: number;
    }> = [];

    let order = 0;
    for (const chunk of input.chunks) {
      const sentences = splitCompleteSentences(chunk.snippet);
      const list = sentences.length > 0 ? sentences : [chunk.snippet.replace(/\s+/g, ' ').trim()];
      for (const sentence of list) {
        const clean = sentence.trim();
        if (!clean) continue;
        const norm = stripDiacritics(clean.toLowerCase());
        let score = 0;
        for (const qt of queryTokens) {
          if (norm.includes(qt)) {
            score += 2;
          }
        }
        // Slight preference for earlier retrieved chunks when scores tie
        candidates.push({
          sourceLabel: chunk.sourceLabel,
          sentence: trimAtWordBoundary(clean, 300),
          score,
          order: order++,
        });
      }
    }

    candidates.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.order - b.order));

    const selected: Array<{ sourceLabel: string; sentence: string }> = [];
    const seen = new Set<string>();
    for (const item of candidates) {
      const key = stripDiacritics(item.sentence.toLowerCase());
      if (seen.has(key)) continue;
      seen.add(key);
      selected.push({ sourceLabel: item.sourceLabel, sentence: item.sentence });
      if (selected.length >= 3) break;
    }

    if (selected.length === 0) {
      return {
        answer: 'Tài liệu bài học hiện tại chưa đề cập nội dung này.',
        provider: 'extractive-fallback',
        model: 'local-extractive-v1',
        fallbackUsed: true,
      };
    }

    const lines = selected.map((s) => `• [${s.sourceLabel}] ${s.sentence}`);

    return {
      answer: lines.join('\n'),
      provider: 'extractive-fallback',
      model: 'local-extractive-v1',
      fallbackUsed: true,
    };
  }
}
