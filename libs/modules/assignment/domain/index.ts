import { AggregateRoot, BaseEntity } from '@unilms/building-blocks/domain';
import { GradingMode, RubricCriterionDto, SubmissionStatus } from '../contracts';
import { extractExtension, SubmissionFileValidatorFactory } from './file-validator.factory';

export * from './file-validator.factory';

// ============================================================================
// Strategy Pattern: Grading Strategies (Scale 10 & Rubric Matrix)
// ============================================================================
export interface GradingInput {
  rawScore?: number;
  rubricCriteria?: RubricCriterionDto[];
}

export interface IGradingStrategy {
  calculateScore(input: GradingInput): number;
}

export class Scale10GradingStrategy implements IGradingStrategy {
  public calculateScore(input: GradingInput): number {
    const score = input.rawScore ?? 0;
    if (score < 0 || score > 10) {
      throw new Error('Thang điểm 10 chỉ chấp nhận giá trị từ 0 đến 10.');
    }
    return Math.round(score * 100) / 100;
  }
}

export class RubricMatrixGradingStrategy implements IGradingStrategy {
  public calculateScore(input: GradingInput): number {
    const criteria = input.rubricCriteria ?? [];
    if (criteria.length === 0) {
      throw new Error('Chấm điểm Rubric yêu cầu ít nhất 1 tiêu chí.');
    }
    let totalWeight = 0;
    let weightedSum = 0;
    for (const c of criteria) {
      if (c.maxPoints <= 0 || c.awardedPoints < 0 || c.awardedPoints > c.maxPoints) {
        throw new Error(`Điểm tiêu chí '${c.name}' không hợp lệ.`);
      }
      totalWeight += c.weight;
      weightedSum += (c.awardedPoints / c.maxPoints) * 10 * c.weight;
    }
    if (totalWeight <= 0) {
      throw new Error('Tổng trọng số Rubric phải lớn hơn 0.');
    }
    return Math.round((weightedSum / totalWeight) * 100) / 100;
  }
}

export class GradingStrategyFactory {
  public static resolve(mode: GradingMode): IGradingStrategy {
    return mode === 'RUBRIC' ? new RubricMatrixGradingStrategy() : new Scale10GradingStrategy();
  }
}

export class AssignmentAggregate extends AggregateRoot<string> {
  public readonly courseOfferingId: string;
  public readonly semesterId: string;
  public title: string;
  public instructions: string;
  public softDeadline: string;
  public hardDeadline: string;
  public allowedExtensions: string[];
  public maxFileSizeBytes: number;
  public weightPercent: number;
  public gradingMode: GradingMode;

  constructor(props: {
    id: string;
    courseOfferingId: string;
    semesterId: string;
    title: string;
    instructions: string;
    softDeadline: string;
    hardDeadline: string;
    allowedExtensions: string[];
    maxFileSizeBytes: number;
    weightPercent: number;
    gradingMode: GradingMode;
  }) {
    super(props.id);
    this.courseOfferingId = props.courseOfferingId;
    this.semesterId = props.semesterId;
    this.title = props.title;
    this.instructions = props.instructions;
    this.softDeadline = props.softDeadline;
    this.hardDeadline = props.hardDeadline;
    this.allowedExtensions = props.allowedExtensions.map((e) => e.toLowerCase());
    this.maxFileSizeBytes = props.maxFileSizeBytes;
    this.weightPercent = props.weightPercent;
    this.gradingMode = props.gradingMode;
  }

  public validateFile(fileName: string, fileSizeBytes: number): void {
    // Factory Method Pattern: resolve concrete validator & block executables (.exe, .bat, ...)
    const validator = SubmissionFileValidatorFactory.createValidator(fileName);
    validator.validate(fileName, fileSizeBytes, this.maxFileSizeBytes);

    const ext = extractExtension(fileName);
    if (!this.allowedExtensions.includes(ext)) {
      throw new Error(
        `Định dạng tệp '${ext || 'unknown'}' không được phép cho bài tập này. Chấp nhận: ${this.allowedExtensions.join(', ')}`,
      );
    }
  }
}

export class SubmissionEntity extends BaseEntity<string> {
  public readonly assignmentId: string;
  public readonly courseOfferingId: string;
  public readonly studentId: string;
  public readonly objectKey: string;
  public readonly idempotencyKey?: string;
  public status: SubmissionStatus;
  public studentCode?: string;
  public studentName?: string;
  public studentEmail?: string;
  public clientSha256?: string;
  public serverSha256?: string;
  public serverTimestamp?: string;
  public isLate = false;
  public score?: number;
  public rubricCriteria?: RubricCriterionDto[];
  public feedback?: string;

  constructor(props: {
    id: string;
    assignmentId: string;
    courseOfferingId: string;
    studentId: string;
    objectKey: string;
    idempotencyKey?: string;
    status?: SubmissionStatus;
    studentCode?: string;
    studentName?: string;
    studentEmail?: string;
  }) {
    super(props.id);
    this.assignmentId = props.assignmentId;
    this.courseOfferingId = props.courseOfferingId;
    this.studentId = props.studentId;
    this.objectKey = props.objectKey;
    this.idempotencyKey = props.idempotencyKey;
    this.status = props.status ?? 'PENDING_UPLOAD';
    this.studentCode = props.studentCode;
    this.studentName = props.studentName;
    this.studentEmail = props.studentEmail;
  }
}
