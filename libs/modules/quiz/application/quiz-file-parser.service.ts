import { BadRequestException, Injectable } from '@nestjs/common';
import * as mammoth from 'mammoth';
import { ParsedQuizFileResultDto } from '../contracts';
import { parseQuizText } from '../domain';

@Injectable()
export class QuizFileParserService {
  public async parseFile(input: {
    fileName: string;
    fileBase64?: string;
    rawText?: string;
    defaultPoints?: number;
  }): Promise<ParsedQuizFileResultDto> {
    let extractedText = input.rawText ?? '';

    if (!extractedText && input.fileBase64) {
      const lowerName = input.fileName.trim().toLowerCase();
      const buffer = Buffer.from(input.fileBase64, 'base64');

      if (lowerName.endsWith('.docx')) {
        try {
          const result = await mammoth.extractRawText({ buffer });
          extractedText = result.value ?? '';
        } catch (err) {
          throw new BadRequestException(
            `Không thể đọc nội dung tệp .docx: ${(err as Error).message}`,
          );
        }
      } else if (lowerName.endsWith('.txt')) {
        extractedText = buffer.toString('utf8');
      } else {
        throw new BadRequestException('Chỉ hỗ trợ tệp câu hỏi định dạng .docx hoặc .txt.');
      }
    }

    if (!extractedText.trim()) {
      throw new BadRequestException('Tệp câu hỏi rỗng hoặc không trích xuất được văn bản.');
    }

    return parseQuizText(extractedText, input.defaultPoints ?? 2);
  }
}
