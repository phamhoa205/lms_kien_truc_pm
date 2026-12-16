/**
 * Factory Method Pattern (Bảng 3.8):
 * Sinh validator tệp bài nộp theo phần mở rộng (.pdf, .docx, .zip, source code)
 * và chặn tuyệt đối tệp thực thi nguy hiểm (.exe, .bat, .dll, ... — TC-02).
 */
export interface ISubmissionFileValidator {
  readonly supportedExtensions: ReadonlyArray<string>;
  validate(fileName: string, fileSizeBytes: number, maxFileSizeBytes: number): void;
}

abstract class BaseFileValidator implements ISubmissionFileValidator {
  public abstract readonly supportedExtensions: ReadonlyArray<string>;

  public validate(fileName: string, fileSizeBytes: number, maxFileSizeBytes: number): void {
    const ext = extractExtension(fileName);
    if (!this.supportedExtensions.includes(ext)) {
      throw new Error(`Định dạng tệp '${ext}' không khớp với ${this.constructor.name}.`);
    }
    if (fileSizeBytes <= 0 || fileSizeBytes > maxFileSizeBytes) {
      throw new Error(
        `Dung lượng tệp vượt quá giới hạn tối đa ${(maxFileSizeBytes / (1024 * 1024)).toFixed(1)}MB.`,
      );
    }
  }
}

export class PdfValidator extends BaseFileValidator {
  public readonly supportedExtensions = ['.pdf'];
}

export class DocxValidator extends BaseFileValidator {
  public readonly supportedExtensions = ['.docx', '.doc'];
}

export class ZipValidator extends BaseFileValidator {
  public readonly supportedExtensions = ['.zip', '.rar', '.7z'];
}

export class SourceCodeValidator extends BaseFileValidator {
  public readonly supportedExtensions = ['.txt', '.sql', '.ts', '.js', '.py', '.java', '.cpp', '.c', '.md'];
}

const BLOCKED_EXECUTABLE_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.msi',
  '.dll',
  '.sh',
  '.ps1',
  '.vbs',
]);

export function extractExtension(fileName: string): string {
  const trimmed = fileName.trim();
  const dotIdx = trimmed.lastIndexOf('.');
  return dotIdx > 0 ? trimmed.slice(dotIdx).toLowerCase() : '';
}

export class SubmissionFileValidatorFactory {
  private static readonly validators: ISubmissionFileValidator[] = [
    new PdfValidator(),
    new DocxValidator(),
    new ZipValidator(),
    new SourceCodeValidator(),
  ];

  public static createValidator(fileName: string): ISubmissionFileValidator {
    const ext = extractExtension(fileName);
    if (!ext || BLOCKED_EXECUTABLE_EXTENSIONS.has(ext)) {
      throw new Error(
        `Tệp '${fileName}' bị từ chối vì định dạng '${ext || 'unknown'}' không an toàn hoặc không được phép nộp.`,
      );
    }

    const matched = this.validators.find((v) => v.supportedExtensions.includes(ext));
    if (!matched) {
      throw new Error(`Không hỗ trợ định dạng tệp '${ext}' trong hệ thống nộp bài UniLMS.`);
    }
    return matched;
  }
}
