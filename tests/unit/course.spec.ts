import { RedisCacheService } from '@unilms/building-blocks/cache';
import { InMemoryEventBus } from '@unilms/building-blocks/event-bus';
import { JwtUserPayload, Role } from '@unilms/building-blocks/security';
import { S3StorageService } from '@unilms/building-blocks/storage';
import { CourseService } from '@unilms/course/application';
import { CourseSectionComposite, LessonLeaf } from '@unilms/course/domain';
import { CourseRepository } from '@unilms/course/infrastructure';

function createMockCache(): RedisCacheService {
  const store = new Map<string, unknown>();
  return {
    getJson: jest.fn(async (key: string) => (store.has(key) ? store.get(key) : null)),
    setJson: jest.fn(async (key: string, val: unknown) => {
      store.set(key, val);
    }),
    delByPrefix: jest.fn(async (prefix: string) => {
      for (const k of store.keys()) {
        if (k.startsWith(prefix)) store.delete(k);
      }
    }),
  } as unknown as RedisCacheService;
}

describe('Course Domain & Application (Composite Tree, Cache-Aside, Prerequisites)', () => {
  let service: CourseService;
  let cache: RedisCacheService;
  let bus: InMemoryEventBus;

  beforeEach(() => {
    const repo = new CourseRepository();
    cache = createMockCache();
    bus = new InMemoryEventBus();
    service = new CourseService(repo, cache, bus);
  });

  it('should compose CourseSectionComposite and LessonLeaf correctly', () => {
    const section = new CourseSectionComposite('s1', 'SE301-HK1-2026', 'Tuần 1', 1);
    section.addLesson(new LessonLeaf('l2', 's1', 'Bài 2', 'VIDEO_LINK', 'https://v', 2, 'l1'));
    section.addLesson(new LessonLeaf('l1', 's1', 'Bài 1', 'PDF', 'a.pdf', 1, null));

    expect(section.countLessons()).toBe(2);
    expect(section.getLessons()[0].id).toBe('l1');
    expect(section.toDto().children).toHaveLength(2);
  });

  it('should support Redis Cache-Aside (MISS then HIT) and invalidate on write', async () => {
    const first = await service.listOfferings({ semesterId: 'HK1-2026' });
    expect(first.cacheHit).toBe(false);
    expect(first.data.length).toBeGreaterThanOrEqual(2);

    const second = await service.listOfferings({ semesterId: 'HK1-2026' });
    expect(second.cacheHit).toBe(true);

    // Search filter
    const search = await service.listOfferings({ q: 'Kiến trúc' });
    expect(search.data.some((c) => c.code === 'SE301')).toBe(true);

    // Create offering invalidates cache
    const created = await service.createOffering({
      code: 'AI401',
      title: 'Trí tuệ Nhân tạo',
      semesterId: 'HK1-2026',
      instructorId: 'gv-1',
      instructorName: 'TS. Nguyễn Văn A',
      credits: 3,
      description: 'AI course',
    });
    expect(created.id).toBe('AI401-HK1-2026');

    const afterCreate = await service.listOfferings({ semesterId: 'HK1-2026' });
    expect(afterCreate.cacheHit).toBe(false);

    expect((await service.deleteOffering(created.id)).deleted).toBe(true);
  });

  it('should cache course tree and allow adding sections & lessons', async () => {
    const t1 = await service.getCourseTree('SE301-HK1-2026');
    expect(t1.cacheHit).toBe(false);
    const t2 = await service.getCourseTree('SE301-HK1-2026');
    expect(t2.cacheHit).toBe(true);

    const sec = await service.createSection('SE301-HK1-2026', 'Tuần 3: Testing', 3);
    const lesson = await service.addLesson('SE301-HK1-2026', sec.id, {
      title: 'Bài 3.1: Jest',
      resourceType: 'SLIDE',
      resourceUrl: 'slide.pptx',
      orderIndex: 1,
    });
    expect(lesson.nodeType).toBe('LESSON');

    const t3 = await service.getCourseTree('SE301-HK1-2026');
    expect(t3.cacheHit).toBe(false);
  });

  it('should enforce lesson prerequisites and compute completion %', async () => {
    await expect(
      service.completeLesson('sv-1', 'SE301-HK1-2026', 'les-se301-2'),
    ).rejects.toThrow(/tiên quyết/);

    const p1 = await service.completeLesson('sv-1', 'SE301-HK1-2026', 'les-se301-1');
    expect(p1.completionPercent).toBe(33);

    const p2 = await service.completeLesson('sv-1', 'SE301-HK1-2026', 'les-se301-2');
    expect(p2.completionPercent).toBe(67);

    const sem = service.upsertSemester({
      id: 'HK3-2026',
      name: 'Học kỳ hè 2026',
      startDate: '2026-07-01',
      endDate: '2026-08-15',
      isActive: false,
    });
    expect(sem.id).toBe('HK3-2026');
    expect(service.listSemesters().length).toBeGreaterThanOrEqual(3);
    expect(service.deleteSemester('HK3-2026').deleted).toBe(true);
    expect(service.getStats().totalCourseOfferings).toBeGreaterThanOrEqual(4);
  });

  it('should support section/lesson update & delete, lesson upload presigned URL, and view-url with prerequisite check', async () => {
    const s3Mock = {
      getPresignedPutUrl: jest.fn(
        async (key: string) => `http://localhost:9000/unilms-files/${key}?sig=put`,
      ),
      getPresignedGetUrl: jest.fn(
        async (key: string) => `http://localhost:9000/unilms-files/${key}?sig=get`,
      ),
      objectExists: jest.fn(async () => true),
    } as unknown as S3StorageService;

    const repo = new CourseRepository();
    const svc = new CourseService(repo, cache, bus, undefined, s3Mock);

    const adminUser: JwtUserPayload = {
      sub: 'admin-1',
      email: 'admin@ictu.edu.vn',
      fullName: 'Admin',
      globalRole: Role.ADMIN,
      mfaVerified: true,
      scopes: [],
    };
    const otherInstructor: JwtUserPayload = {
      sub: 'gv-other',
      email: 'gv.other@ictu.edu.vn',
      fullName: 'Other GV',
      globalRole: Role.INSTRUCTOR,
      mfaVerified: false,
      scopes: [{ role: Role.INSTRUCTOR, semesterId: 'HK1-2026', courseOfferingId: 'DB202-HK1-2026' }],
    };

    // Presigned upload URL validation & generation
    await expect(
      svc.requestLessonUploadPresignedUrl('SE301-HK1-2026', {
        fileName: 'malware.exe',
        contentType: 'application/octet-stream',
        fileSizeBytes: 1024,
      }),
    ).rejects.toThrow();

    const uploadRes = await svc.requestLessonUploadPresignedUrl('SE301-HK1-2026', {
      fileName: 'chuong-3.pdf',
      contentType: 'application/pdf',
      fileSizeBytes: 2048,
    });
    expect(uploadRes.uploadUrl).toContain('sig=put');

    // Section & Lesson CRUD + unauthorized instructor blocked
    const sec = await svc.createSection('SE301-HK1-2026', 'Tuần 4', 4);
    await expect(
      svc.updateSection('SE301-HK1-2026', sec.id, 'Hack', otherInstructor),
    ).rejects.toThrow();

    const updatedSec = await svc.updateSection(
      'SE301-HK1-2026',
      sec.id,
      'Tuần 4 (Cập nhật)',
      adminUser,
    );
    expect(updatedSec.title).toBe('Tuần 4 (Cập nhật)');

    const les = await svc.addLesson('SE301-HK1-2026', sec.id, {
      title: 'Bài 4.1',
      resourceType: 'PDF',
      resourceUrl: uploadRes.resourceUrl,
      orderIndex: 1,
    });
    const updatedLes = await svc.updateLesson(
      'SE301-HK1-2026',
      les.id,
      { title: 'Bài 4.1 (V2)' },
      adminUser,
    );
    expect(updatedLes.title).toBe('Bài 4.1 (V2)');

    // Lesson view-url: S3 Presigned GET for PDF, prerequisite enforced for student
    const viewS3 = await svc.getLessonViewUrl('sv-1', 'SE301-HK1-2026', les.id, Role.STUDENT);
    expect(viewS3.url).toContain('sig=get');
    await expect(
      svc.getLessonViewUrl('sv-1', 'SE301-HK1-2026', 'les-se301-2', Role.STUDENT),
    ).rejects.toThrow(/tiên quyết/);

    // Delete lesson & section
    expect((await svc.deleteLesson('SE301-HK1-2026', les.id, adminUser)).deleted).toBe(true);
    expect((await svc.deleteSection('SE301-HK1-2026', sec.id, adminUser)).deleted).toBe(true);

    // Composite removeLesson edge case
    const comp = new CourseSectionComposite('s-x', 'SE301-HK1-2026', 'Test', 1);
    comp.addLesson(new LessonLeaf('l-x', 's-x', 'L1', 'PDF', 'a.pdf', 1, null));
    expect(comp.removeLesson('l-x')).toBe(true);
    expect(comp.removeLesson('missing')).toBe(false);
  });
});
