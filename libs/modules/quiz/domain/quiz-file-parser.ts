import {
  ParsedQuestionDto,
  ParsedQuizFileResultDto,
  QuestionBankItemDto,
  QuestionOptionDto,
  QuestionType,
} from '../contracts';

const TAG_REGEX = /^\[(SINGLE|MULTI|TF|MATCH|ORDER)\]\s*(.*)$/i;
const OPTION_REGEX = /^([A-F])[.)]\s*(.+)$/i;
const ANSWER_REGEX = /^(?:Đáp án|Dap an|Answer)\s*:\s*(.+)$/i;
const BULLET_PAIR_REGEX = /^[-*•]\s*(.+?)\s*\|\s*(.+)$/;
const ORDER_LINE_REGEX = /^(\d+)[.)]\s*(.+)$/;

function normalizeTfValue(raw: string): 'Đúng' | 'Sai' | null {
  const v = raw.trim().toLowerCase();
  if (v === 'đúng' || v === 'dung' || v === 'true' || v === 't' || v === 'đ') return 'Đúng';
  if (v === 'sai' || v === 'false' || v === 'f' || v === 's') return 'Sai';
  return null;
}

export function parseQuizText(rawText: string, defaultPoints = 2): ParsedQuizFileResultDto {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const blocks: Array<{ type: QuestionType; headerLine: number; lines: string[] }> = [];
  const errors: string[] = [];

  let current: { type: QuestionType; headerLine: number; lines: string[] } | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    const tagMatch = trimmed.match(TAG_REGEX);
    if (tagMatch) {
      if (current) blocks.push(current);
      const type = tagMatch[1].toUpperCase() as QuestionType;
      const inlinePrompt = tagMatch[2]?.trim();
      current = {
        type,
        headerLine: i + 1,
        lines: inlinePrompt ? [inlinePrompt] : [],
      };
    } else if (current) {
      current.lines.push(trimmed);
    }
  }
  if (current) blocks.push(current);

  const counts: Record<QuestionType, number> = {
    SINGLE: 0,
    MULTI: 0,
    TF: 0,
    MATCH: 0,
    ORDER: 0,
  };
  const questions: ParsedQuestionDto[] = [];

  for (const block of blocks) {
    if (block.lines.length === 0) {
      errors.push(`Dòng ${block.headerLine}: Thẻ [${block.type}] không có nội dung câu hỏi.`);
      continue;
    }

    if (block.type === 'SINGLE' || block.type === 'MULTI') {
      const promptParts: string[] = [];
      const options: QuestionOptionDto[] = [];
      let answerRaw = '';

      for (const line of block.lines) {
        const ansMatch = line.match(ANSWER_REGEX);
        if (ansMatch) {
          answerRaw = ansMatch[1].trim();
          continue;
        }
        const optMatch = line.match(OPTION_REGEX);
        if (optMatch) {
          options.push({ id: optMatch[1].toUpperCase(), text: optMatch[2].trim() });
          continue;
        }
        if (options.length === 0) {
          promptParts.push(line);
        }
      }

      const prompt = promptParts.join(' ').trim();
      if (!prompt || options.length < 2 || !answerRaw) {
        errors.push(
          `Dòng ${block.headerLine} [${block.type}]: Thiếu đề bài, phương án (A./B.) hoặc dòng "Đáp án:".`,
        );
        continue;
      }

      if (block.type === 'SINGLE') {
        const ans = answerRaw.split(/[\s,;]+/)[0].toUpperCase();
        if (!options.some((o) => o.id === ans)) {
          errors.push(`Dòng ${block.headerLine} [SINGLE]: Đáp án '${ans}' không nằm trong danh sách phương án.`);
          continue;
        }
        questions.push({
          questionType: 'SINGLE',
          prompt,
          options,
          correctOptionId: ans,
          payloadJson: { options },
          correctAnswerJson: ans,
          points: defaultPoints,
        });
        counts.SINGLE += 1;
      } else {
        const ansList = answerRaw
          .split(/[\s,;]+/)
          .map((x) => x.trim().toUpperCase())
          .filter(Boolean);
        const uniqueValid = Array.from(new Set(ansList)).filter((a) =>
          options.some((o) => o.id === a),
        );
        if (uniqueValid.length === 0) {
          errors.push(`Dòng ${block.headerLine} [MULTI]: Không nhận diện được đáp án hợp lệ từ '${answerRaw}'.`);
          continue;
        }
        uniqueValid.sort();
        questions.push({
          questionType: 'MULTI',
          prompt,
          options,
          correctOptionId: uniqueValid.join(','),
          payloadJson: { options },
          correctAnswerJson: uniqueValid,
          points: defaultPoints,
        });
        counts.MULTI += 1;
      }
    } else if (block.type === 'TF') {
      const promptParts: string[] = [];
      const statements: Array<{ id: string; text: string }> = [];
      const correctMap: Record<string, 'Đúng' | 'Sai'> = {};

      for (const line of block.lines) {
        const pairMatch = line.match(BULLET_PAIR_REGEX);
        if (pairMatch) {
          const tf = normalizeTfValue(pairMatch[2]);
          if (!tf) {
            errors.push(`Dòng ${block.headerLine} [TF]: Giá trị '${pairMatch[2]}' phải là Đúng hoặc Sai.`);
            continue;
          }
          const id = `s${statements.length + 1}`;
          statements.push({ id, text: pairMatch[1].trim() });
          correctMap[id] = tf;
        } else if (statements.length === 0) {
          promptParts.push(line);
        }
      }

      const prompt = promptParts.join(' ').trim();
      if (!prompt || statements.length === 0) {
        errors.push(`Dòng ${block.headerLine} [TF]: Thiếu đề bài hoặc các dòng "- <nhận định> | Đúng/Sai".`);
        continue;
      }

      questions.push({
        questionType: 'TF',
        prompt,
        options: [],
        correctOptionId: 'TF',
        payloadJson: { statements },
        correctAnswerJson: correctMap,
        points: defaultPoints,
      });
      counts.TF += 1;
    } else if (block.type === 'MATCH') {
      const promptParts: string[] = [];
      const leftItems: Array<{ id: string; text: string }> = [];
      const rightSet = new Set<string>();
      const correctMap: Record<string, string> = {};

      for (const line of block.lines) {
        const pairMatch = line.match(BULLET_PAIR_REGEX);
        if (pairMatch) {
          const id = `m${leftItems.length + 1}`;
          const leftText = pairMatch[1].trim();
          const rightText = pairMatch[2].trim();
          leftItems.push({ id, text: leftText });
          rightSet.add(rightText);
          correctMap[id] = rightText;
        } else if (leftItems.length === 0) {
          promptParts.push(line);
        }
      }

      const prompt = promptParts.join(' ').trim();
      if (!prompt || leftItems.length < 2) {
        errors.push(`Dòng ${block.headerLine} [MATCH]: Cần tối thiểu 2 cặp "- <mục trái> | <mục phải>".`);
        continue;
      }

      questions.push({
        questionType: 'MATCH',
        prompt,
        options: [],
        correctOptionId: 'MATCH',
        payloadJson: { leftItems, rightOptions: Array.from(rightSet) },
        correctAnswerJson: correctMap,
        points: defaultPoints,
      });
      counts.MATCH += 1;
    } else if (block.type === 'ORDER') {
      const promptParts: string[] = [];
      const orderItems: string[] = [];

      for (const line of block.lines) {
        const ordMatch = line.match(ORDER_LINE_REGEX);
        if (ordMatch) {
          orderItems.push(ordMatch[2].trim());
        } else if (orderItems.length === 0) {
          promptParts.push(line);
        }
      }

      const prompt = promptParts.join(' ').trim();
      if (!prompt || orderItems.length < 2) {
        errors.push(`Dòng ${block.headerLine} [ORDER]: Cần tối thiểu 2 bước đánh số "1. ...", "2. ...".`);
        continue;
      }

      questions.push({
        questionType: 'ORDER',
        prompt,
        options: [],
        correctOptionId: 'ORDER',
        payloadJson: { orderItems },
        correctAnswerJson: orderItems,
        points: defaultPoints,
      });
      counts.ORDER += 1;
    }
  }

  return {
    questions,
    counts,
    errors,
    totalParsed: questions.length,
  };
}

/**
 * Automated grading for all 5 question types:
 * - SINGLE: exact option id match
 * - MULTI: exact set match (all correct, no extras)
 * - TF: proportional score per statement (all correct -> full points)
 * - MATCH: proportional score per matched pair (all correct -> full points)
 * - ORDER: exact sequence match
 */
export function scoreQuestionAnswer(bankItem: QuestionBankItemDto, studentAnswer: unknown): number {
  if (studentAnswer === undefined || studentAnswer === null) return 0;

  const qType: QuestionType = bankItem.questionType ?? 'SINGLE';
  const maxPoints = bankItem.points;

  if (qType === 'SINGLE') {
    const expected = String(bankItem.correctAnswerJson ?? bankItem.correctOptionId).trim().toUpperCase();
    const actual = String(studentAnswer).trim().toUpperCase();
    return actual === expected ? maxPoints : 0;
  }

  if (qType === 'MULTI') {
    const expectedArr = Array.isArray(bankItem.correctAnswerJson)
      ? bankItem.correctAnswerJson.map((x) => String(x).trim().toUpperCase()).sort()
      : String(bankItem.correctOptionId)
          .split(',')
          .map((x) => x.trim().toUpperCase())
          .filter(Boolean)
          .sort();
    const actualArr = Array.isArray(studentAnswer)
      ? Array.from(new Set(studentAnswer.map((x) => String(x).trim().toUpperCase()))).sort()
      : [];
    if (expectedArr.length === 0 || expectedArr.length !== actualArr.length) return 0;
    const allMatch = expectedArr.every((v, idx) => v === actualArr[idx]);
    return allMatch ? maxPoints : 0;
  }

  if (qType === 'TF' || qType === 'MATCH') {
    const expectedMap = (bankItem.correctAnswerJson ?? {}) as Record<string, string>;
    const actualMap = (typeof studentAnswer === 'object' && !Array.isArray(studentAnswer)
      ? studentAnswer
      : {}) as Record<string, string>;
    const keys = Object.keys(expectedMap);
    if (keys.length === 0) return 0;
    let correctCount = 0;
    for (const k of keys) {
      if (String(actualMap[k] ?? '').trim() === String(expectedMap[k]).trim()) {
        correctCount += 1;
      }
    }
    return Math.round((correctCount / keys.length) * maxPoints * 100) / 100;
  }

  if (qType === 'ORDER') {
    const expectedOrder = Array.isArray(bankItem.correctAnswerJson)
      ? bankItem.correctAnswerJson.map((x) => String(x).trim())
      : [];
    const actualOrder = Array.isArray(studentAnswer)
      ? studentAnswer.map((x) => String(x).trim())
      : [];
    if (expectedOrder.length === 0 || expectedOrder.length !== actualOrder.length) return 0;
    const exactMatch = expectedOrder.every((step, idx) => step === actualOrder[idx]);
    return exactMatch ? maxPoints : 0;
  }

  return 0;
}
