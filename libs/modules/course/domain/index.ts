import { AggregateRoot } from '@unilms/building-blocks/domain';
import {
  CourseSectionNodeDto,
  LessonNodeDto,
  LessonResourceType,
} from '../contracts';

export * from './rag-retrieval';

// ============================================================================
// Composite Pattern: CourseTreeComponent -> CourseSectionComposite & LessonLeaf
// ============================================================================
export abstract class CourseTreeComponent {
  constructor(
    public readonly id: string,
    public title: string,
    public readonly orderIndex: number,
  ) {}

  public abstract countLessons(): number;
  public abstract toDto(): CourseSectionNodeDto | LessonNodeDto;
}

export class LessonLeaf extends CourseTreeComponent {
  constructor(
    id: string,
    public readonly sectionId: string,
    title: string,
    public resourceType: LessonResourceType,
    public resourceUrl: string,
    orderIndex: number,
    public readonly prerequisiteLessonId: string | null = null,
  ) {
    super(id, title, orderIndex);
  }

  public countLessons(): number {
    return 1;
  }

  public toDto(): LessonNodeDto {
    return {
      id: this.id,
      nodeType: 'LESSON',
      sectionId: this.sectionId,
      title: this.title,
      resourceType: this.resourceType,
      resourceUrl: this.resourceUrl,
      orderIndex: this.orderIndex,
      prerequisiteLessonId: this.prerequisiteLessonId,
    };
  }
}

export class CourseSectionComposite extends CourseTreeComponent {
  private readonly children: LessonLeaf[] = [];

  constructor(
    id: string,
    public readonly courseOfferingId: string,
    title: string,
    orderIndex: number,
  ) {
    super(id, title, orderIndex);
  }

  public addLesson(lesson: LessonLeaf): void {
    this.children.push(lesson);
    this.children.sort((a, b) => a.orderIndex - b.orderIndex);
  }

  public removeLesson(lessonId: string): boolean {
    const idx = this.children.findIndex((c) => c.id === lessonId);
    if (idx === -1) return false;
    this.children.splice(idx, 1);
    return true;
  }

  public getLessons(): ReadonlyArray<LessonLeaf> {
    return [...this.children];
  }

  public countLessons(): number {
    return this.children.reduce((acc, item) => acc + item.countLessons(), 0);
  }

  public toDto(): CourseSectionNodeDto {
    return {
      id: this.id,
      nodeType: 'SECTION',
      courseOfferingId: this.courseOfferingId,
      title: this.title,
      orderIndex: this.orderIndex,
      children: this.children.map((c) => c.toDto()),
    };
  }
}

export interface CourseOfferingProps {
  id: string;
  code: string;
  title: string;
  semesterId: string;
  instructorId: string;
  instructorName: string;
  credits: number;
  description: string;
}

export class CourseOfferingAggregate extends AggregateRoot<string> {
  public readonly code: string;
  public title: string;
  public readonly semesterId: string;
  public readonly instructorId: string;
  public readonly instructorName: string;
  public credits: number;
  public description: string;

  constructor(props: CourseOfferingProps) {
    super(props.id);
    this.code = props.code;
    this.title = props.title;
    this.semesterId = props.semesterId;
    this.instructorId = props.instructorId;
    this.instructorName = props.instructorName;
    this.credits = props.credits;
    this.description = props.description;
  }
}
