export interface LabeledTextSegment {
  sourceLabel: string;
  text: string;
}

export interface LessonChunkRecord {
  chunkId: string;
  moduleId: string;
  offeringId: string;
  sourceLabel: string;
  chunkIndex: number;
  content: string;
  normalizedText: string;
  contentHash: string;
}

export interface RetrievedChunkResult {
  chunk: LessonChunkRecord;
  score: number;
}

const VIETNAMESE_STOPWORDS = new Set([
  'la', 'cua', 'va', 'cac', 'cho', 'trong', 've', 'gi', 'nao', 'nhu', 'the',
  'co', 'khong', 'duoc', 'mot', 'nhung', 'nay', 'do', 'voi', 'tai', 'tu', 'den',
  'hay', 'giup', 'toi', 'em', 'ban', 'bai', 'hoc', 'nay', 'tai', 'lieu',
]);

export function stripVietnameseDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

export function normalizeVietnameseText(input: string): string {
  const lower = input.toLowerCase().replace(/\s+/g, ' ').trim();
  const stripped = stripVietnameseDiacritics(lower);
  return `${lower} ${stripped}`.trim();
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !VIETNAMESE_STOPWORDS.has(stripVietnameseDiacritics(t)));
}

export function chunkLabeledSegments(
  segments: LabeledTextSegment[],
  chunkSize = 650,
  overlap = 120,
): Array<{ sourceLabel: string; chunkIndex: number; content: string; normalizedText: string }> {
  const result: Array<{
    sourceLabel: string;
    chunkIndex: number;
    content: string;
    normalizedText: string;
  }> = [];

  let globalIndex = 0;
  for (const seg of segments) {
    const clean = seg.text.replace(/\s+/g, ' ').trim();
    if (!clean) continue;

    if (clean.length <= chunkSize) {
      result.push({
        sourceLabel: seg.sourceLabel,
        chunkIndex: globalIndex++,
        content: clean,
        normalizedText: normalizeVietnameseText(clean),
      });
      continue;
    }

    let start = 0;
    const step = Math.max(100, chunkSize - overlap);
    while (start < clean.length) {
      let end = Math.min(clean.length, start + chunkSize);
      // Try not to split mid-word
      if (end < clean.length) {
        const lastSpace = clean.lastIndexOf(' ', end);
        if (lastSpace > start + Math.floor(chunkSize * 0.5)) {
          end = lastSpace;
        }
      }
      const slice = clean.slice(start, end).trim();
      if (slice.length > 0) {
        result.push({
          sourceLabel: seg.sourceLabel,
          chunkIndex: globalIndex++,
          content: slice,
          normalizedText: normalizeVietnameseText(slice),
        });
      }
      if (end >= clean.length) break;
      start = Math.max(start + 1, end - overlap);
    }
  }

  return result;
}

export function isSummaryQuestion(question: string): boolean {
  const stripped = stripVietnameseDiacritics(question.toLowerCase());
  const summaryTriggers = [
    'tom tat',
    'noi dung chinh',
    'y chinh',
    'tong quan',
    'khai quat',
    'summary',
    'overview',
    'bai nay noi ve gi',
  ];
  return summaryTriggers.some((phrase) => stripped.includes(phrase));
}

/**
 * Lightweight Vietnamese-aware BM25/TF-IDF retrieval over chunks.
 * Supports both accented and accent-stripped queries + phrase match bonus,
 * and evenly-spaced sampling for summary-style questions.
 */
export function retrieveTopChunks(
  chunks: LessonChunkRecord[],
  question: string,
  topK = 5,
): RetrievedChunkResult[] {
  if (chunks.length === 0) return [];

  if (isSummaryQuestion(question)) {
    const count = Math.min(topK, chunks.length);
    if (chunks.length <= count) {
      return chunks.map((chunk, idx) => ({
        chunk,
        score: Number((1 - idx * 0.05).toFixed(3)),
      }));
    }
    const picked: RetrievedChunkResult[] = [];
    const seen = new Set<number>();
    for (let i = 0; i < count; i += 1) {
      const pos = Math.round((i * (chunks.length - 1)) / (count - 1));
      if (!seen.has(pos)) {
        seen.add(pos);
        picked.push({
          chunk: chunks[pos],
          score: Number((1 - i * 0.05).toFixed(3)),
        });
      }
    }
    return picked;
  }

  const qLower = question.toLowerCase().trim();
  const qStripped = stripVietnameseDiacritics(qLower);
  const queryAccentedTokens = tokenize(qLower);
  const queryStrippedTokens = Array.from(new Set(tokenize(qStripped)));
  const allQueryTerms = Array.from(new Set([...queryAccentedTokens, ...queryStrippedTokens]));

  if (allQueryTerms.length === 0) {
    return chunks.slice(0, topK).map((chunk, idx) => ({
      chunk,
      score: Number((0.5 - idx * 0.05).toFixed(3)),
    }));
  }

  const N = chunks.length;
  const docFreq = new Map<string, number>();
  const docTokensList = chunks.map((c) => {
    const norm = c.normalizedText || normalizeVietnameseText(c.content);
    const tokens = norm
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    const unique = new Set(tokens);
    for (const term of allQueryTerms) {
      if (unique.has(term)) {
        docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
      }
    }
    return { norm, tokens };
  });

  const avgDocLen =
    docTokensList.reduce((acc, d) => acc + d.tokens.length, 0) / Math.max(1, N);
  const k1 = 1.5;
  const b = 0.75;

  const scored: RetrievedChunkResult[] = chunks.map((chunk, idx) => {
    const { norm, tokens } = docTokensList[idx];
    const dl = Math.max(1, tokens.length);
    const tfMap = new Map<string, number>();
    for (const t of tokens) {
      tfMap.set(t, (tfMap.get(t) ?? 0) + 1);
    }

    let score = 0;
    for (const term of allQueryTerms) {
      const tf = tfMap.get(term) ?? 0;
      if (tf === 0) continue;
      const df = docFreq.get(term) ?? 0;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      const bm25Term = (idf * (tf * (k1 + 1))) / (tf + k1 * (1 - b + (b * dl) / avgDocLen));
      score += bm25Term;
    }

    // Bonus for matching multi-word phrase (accented or accent-stripped)
    if (queryStrippedTokens.length >= 2) {
      const phrase = queryStrippedTokens.slice(0, 4).join(' ');
      if (phrase.length >= 5 && norm.includes(phrase)) {
        score += 2.5;
      }
    }

    return {
      chunk,
      score: Number(score.toFixed(3)),
    };
  });

  scored.sort((a, b) => b.score - a.score || a.chunk.chunkIndex - b.chunk.chunkIndex);

  const positive = scored.filter((s) => s.score > 0);
  if (positive.length > 0) {
    return positive.slice(0, topK);
  }

  return scored.slice(0, Math.min(3, scored.length));
}
