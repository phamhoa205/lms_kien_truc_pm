import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import JSZip from 'jszip';
import * as mammoth from 'mammoth';
import { LabeledTextSegment } from '../domain';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const pdfParse: (
  dataBuffer: Buffer,
  options?: { pagerender?: (pageData: any) => Promise<string> | string },
) => Promise<{ text: string; numpages: number }> = require('pdf-parse');

export const SCANNED_PDF_ERROR_MESSAGE =
  'Tài liệu PDF dạng ảnh quét chưa có lớp văn bản để AI trích xuất. Vui lòng dùng PDF văn bản, Slide (.pptx) hoặc tệp .txt.';

@Injectable()
export class LessonTextExtractor {
  public detectFileType(resourceUrl: string): 'pdf' | 'pptx' | 'docx' | 'txt' | 'md' | 'unknown' {
    const clean = resourceUrl.split('?')[0].toLowerCase();
    if (clean.endsWith('.pdf')) return 'pdf';
    if (clean.endsWith('.pptx')) return 'pptx';
    if (clean.endsWith('.docx')) return 'docx';
    if (clean.endsWith('.txt')) return 'txt';
    if (clean.endsWith('.md')) return 'md';
    return 'unknown';
  }

  public async extractSegments(
    buffer: Buffer,
    fileNameOrUrl: string,
  ): Promise<{ fileType: string; segments: LabeledTextSegment[] }> {
    const fileType = this.detectFileType(fileNameOrUrl);

    if (fileType === 'pdf') {
      const segments = await this.extractPdfSegments(buffer);
      return { fileType, segments };
    }

    if (fileType === 'pptx') {
      const segments = await this.extractPptxSegments(buffer);
      return { fileType, segments };
    }

    if (fileType === 'docx') {
      const res = await mammoth.extractRawText({ buffer });
      const segments = this.splitParagraphSegments(res.value || '');
      if (segments.length === 0) {
        throw new UnprocessableEntityException(
          'Tệp DOCX không có nội dung văn bản để AI trích xuất.',
        );
      }
      return { fileType, segments };
    }

    if (fileType === 'txt' || fileType === 'md') {
      const text = buffer.toString('utf8');
      const segments = this.splitParagraphSegments(text);
      if (segments.length === 0) {
        throw new UnprocessableEntityException(
          'Tệp văn bản trống, chưa có nội dung để AI trích xuất.',
        );
      }
      return { fileType, segments };
    }

    throw new UnprocessableEntityException(
      `Định dạng tệp '${fileNameOrUrl}' chưa được hỗ trợ trích xuất AI (hỗ trợ .pdf, .pptx, .docx, .txt, .md).`,
    );
  }

  private async extractPdfSegments(buffer: Buffer): Promise<LabeledTextSegment[]> {
    const pageTexts: string[] = [];

    let parsed: { text: string; numpages: number };
    try {
      parsed = await pdfParse(buffer, {
        pagerender: async (pageData: { getTextContent: () => Promise<{ items: Array<{ str?: string }> }> }) => {
          const content = await pageData.getTextContent();
          const text = content.items
            .map((item) => item.str ?? '')
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          pageTexts.push(text);
          return text;
        },
      });
    } catch {
      throw new UnprocessableEntityException(SCANNED_PDF_ERROR_MESSAGE);
    }

    const joined = (pageTexts.length > 0 ? pageTexts.join(' ') : parsed.text ?? '')
      .replace(/\s+/g, ' ')
      .trim();

    if (joined.length < 30) {
      throw new UnprocessableEntityException(SCANNED_PDF_ERROR_MESSAGE);
    }

    if (pageTexts.length > 0) {
      const segments: LabeledTextSegment[] = [];
      pageTexts.forEach((txt, idx) => {
        if (txt.trim().length > 0) {
          segments.push({
            sourceLabel: `Trang ${idx + 1}`,
            text: txt.trim(),
          });
        }
      });
      if (segments.length > 0) return segments;
    }

    return this.splitParagraphSegments(parsed.text ?? '');
  }

  private async extractPptxSegments(buffer: Buffer): Promise<LabeledTextSegment[]> {
    const zip = await JSZip.loadAsync(buffer);
    const slideEntries: Array<{ num: number; name: string }> = [];

    for (const fileName of Object.keys(zip.files)) {
      const match = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(fileName);
      if (match) {
        slideEntries.push({ num: Number(match[1]), name: fileName });
      }
    }

    slideEntries.sort((a, b) => a.num - b.num);

    const segments: LabeledTextSegment[] = [];
    for (const entry of slideEntries) {
      const xml = await zip.files[entry.name].async('string');
      const matches = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g));
      const text = matches
        .map((m) => this.decodeXmlEntities(m[1]))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (text.length > 0) {
        segments.push({
          sourceLabel: `Slide ${entry.num}`,
          text,
        });
      }
    }

    if (segments.length === 0) {
      throw new UnprocessableEntityException(
        'Tệp Slide (.pptx) không có lớp văn bản để AI trích xuất.',
      );
    }

    return segments;
  }

  private splitParagraphSegments(rawText: string): LabeledTextSegment[] {
    const blocks = rawText
      .split(/\r?\n\s*\r?\n/)
      .map((b) => b.replace(/\s+/g, ' ').trim())
      .filter((b) => b.length > 0);

    if (blocks.length === 0) {
      const single = rawText.replace(/\s+/g, ' ').trim();
      return single ? [{ sourceLabel: 'Đoạn 1', text: single }] : [];
    }

    return blocks.map((text, idx) => ({
      sourceLabel: `Đoạn ${idx + 1}`,
      text,
    }));
  }

  private decodeXmlEntities(text: string): string {
    return text
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'");
  }
}
