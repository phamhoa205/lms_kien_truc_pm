import 'dotenv/config';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { ensureS3BucketAndCors } from '../libs/building-blocks/storage/s3-storage.service';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://unilms:unilms_secret@localhost:5432/unilms_db';
const S3_ENDPOINT = process.env.MINIO_ENDPOINT ?? 'http://localhost:9000';
const S3_ACCESS_KEY = process.env.MINIO_ACCESS_KEY ?? 'unilms_minio';
const S3_SECRET_KEY = process.env.MINIO_SECRET_KEY ?? 'unilms_minio_secret';
const S3_BUCKET = process.env.MINIO_BUCKET ?? 'unilms-files';

const IDS = {
  admin: '11111111-1111-4111-8111-111111111101',
  gv1: '22222222-2222-4222-8222-222222222201',
  gv2: '22222222-2222-4222-8222-222222222202',
  gv3: '22222222-2222-4222-8222-222222222203',
  gv4: '22222222-2222-4222-8222-222222222204',
  gv5: '22222222-2222-4222-8222-222222222205',
};

function studentUuid(index: number): string {
  return `33333333-3333-4333-8333-${String(index).padStart(12, '0')}`;
}

function questionUuid(index: number): string {
  return `66666666-6666-4666-8666-${String(1000 + index).padStart(12, '0')}`;
}

async function seed(): Promise<void> {
  const useSsl =
    DATABASE_URL.includes('sslmode=require') ||
    DATABASE_URL.includes('neon.tech') ||
    process.env.NODE_ENV === 'production';
  const pool = new Pool({
    connectionString: DATABASE_URL,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
  });
  const client = await pool.connect();

  try {
    console.log('Connecting to PostgreSQL:', DATABASE_URL.replace(/:[^:@]+@/, ':***@'));
    await client.query('BEGIN');

    const passwordHash = await bcrypt.hash('Ictu@2026', 10);

    // -------------------------------------------------------------------------
    // 1. IAM SCHEMA: 1 Admin, 5 Giảng viên, 50 Sinh viên (@ictu.edu.vn) — Bảng 5.1
    //    (Giữ nguyên 4 tài khoản mẫu đầu tiên cho Login nhanh & Test)
    // -------------------------------------------------------------------------
    const coreUsers = [
      { id: IDS.admin, email: 'admin@ictu.edu.vn', fullName: 'Quản trị Hệ thống UniLMS', code: 'ADMIN001', role: 'ADMIN', mfa: true },
      { id: IDS.gv1, email: 'gv.nguyenvana@ictu.edu.vn', fullName: 'TS. Nguyễn Văn A', code: 'GV001', role: 'INSTRUCTOR', mfa: true },
      { id: IDS.gv2, email: 'gv.tranthib@ictu.edu.vn', fullName: 'ThS. Trần Thị B', code: 'GV002', role: 'INSTRUCTOR', mfa: false },
      { id: IDS.gv3, email: 'gv.phamvanc@ictu.edu.vn', fullName: 'TS. Phạm Văn C', code: 'GV003', role: 'INSTRUCTOR', mfa: true },
      { id: IDS.gv4, email: 'gv.lethid@ictu.edu.vn', fullName: 'ThS. Lê Thị D', code: 'GV004', role: 'INSTRUCTOR', mfa: false },
      { id: IDS.gv5, email: 'gv.hoangvane@ictu.edu.vn', fullName: 'TS. Hoàng Văn E', code: 'GV005', role: 'INSTRUCTOR', mfa: false },
    ];

    const firstFiveNames = [
      'Lê Minh Tuấn',
      'Phạm Thu Hà',
      'Nguyễn Hoàng Nam',
      'Trần Ngọc Linh',
      'Đỗ Quang Huy',
    ];

    const students = Array.from({ length: 50 }, (_, idx) => {
      const n = idx + 1;
      const padded = String(n).padStart(2, '0');
      return {
        id: studentUuid(n),
        email: `sv${padded}@ictu.edu.vn`,
        fullName: firstFiveNames[idx] ?? `Sinh viên ICTU ${padded}`,
        code: `DTC225480201${String(n).padStart(3, '0')}`,
        role: 'STUDENT',
        mfa: false,
      };
    });

    const allUsers = [...coreUsers, ...students];

    for (const u of allUsers) {
      await client.query(
        `INSERT INTO iam_schema.users
          (id, email, password_hash, full_name, student_or_staff_code, global_role, mfa_enabled, sso_provider)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'ICTU_SSO')
         ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, mfa_enabled = EXCLUDED.mfa_enabled`,
        [u.id, u.email, passwordHash, u.fullName, u.code, u.role, u.mfa],
      );
    }

    // -------------------------------------------------------------------------
    // 2. COURSE SCHEMA: 2 Học kỳ & 5 Lớp học phần — Bảng 5.1
    // -------------------------------------------------------------------------
    const semesters = [
      { id: 'HK1-2026', name: 'Học kỳ 1 Năm học 2026-2027', start: '2026-09-01', end: '2027-01-15', active: true },
      { id: 'HK2-2026', name: 'Học kỳ 2 Năm học 2026-2027', start: '2027-02-01', end: '2027-06-15', active: false },
    ];

    for (const s of semesters) {
      await client.query(
        `INSERT INTO course_schema.semesters (id, name, start_date, end_date, is_active)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO NOTHING`,
        [s.id, s.name, s.start, s.end, s.active],
      );
    }

    const offerings = [
      { id: 'SE301-HK1-2026', code: 'SE301', title: 'Kiến trúc Phần mềm', semesterId: 'HK1-2026', instructorId: IDS.gv1, credits: 3, desc: 'Modular Monolith, Event-Driven Architecture, Clean Architecture và Microservices.' },
      { id: 'DB202-HK1-2026', code: 'DB202', title: 'Cơ sở Dữ liệu', semesterId: 'HK1-2026', instructorId: IDS.gv2, credits: 3, desc: 'Mô hình quan hệ, SQL nâng cao, Index, Transaction và tối ưu truy vấn PostgreSQL.' },
      { id: 'NT204-HK2-2026', code: 'NT204', title: 'Mạng Máy tính', semesterId: 'HK2-2026', instructorId: IDS.gv2, credits: 3, desc: 'Mô hình OSI, TCP/IP, Định tuyến, DNS, HTTP/2 và Bảo mật mạng.' },
      { id: 'WB305-HK2-2026', code: 'WB305', title: 'Công nghệ Web', semesterId: 'HK2-2026', instructorId: IDS.gv1, credits: 3, desc: 'React, TypeScript, TailwindCSS, REST API với NestJS + Fastify và Object Storage.' },
      { id: 'AI401-HK1-2026', code: 'AI401', title: 'Trí tuệ Nhân tạo', semesterId: 'HK1-2026', instructorId: IDS.gv3, credits: 3, desc: 'Tìm kiếm heuristic, Học máy có giám sát và Hệ chuyên gia ứng dụng.' },
    ];

    for (const c of offerings) {
      await client.query(
        `INSERT INTO course_schema.course_offerings
          (id, code, title, semester_id, instructor_id, credits, description)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO NOTHING`,
        [c.id, c.code, c.title, c.semesterId, c.instructorId, c.credits, c.desc],
      );
    }

    // Scoped RBAC Assignments (5 Instructors + 50 Students across 5 courses)
    const scopedRoles = [
      { userId: IDS.gv1, role: 'INSTRUCTOR', semesterId: 'HK1-2026', courseOfferingId: 'SE301-HK1-2026' },
      { userId: IDS.gv1, role: 'INSTRUCTOR', semesterId: 'HK2-2026', courseOfferingId: 'WB305-HK2-2026' },
      { userId: IDS.gv2, role: 'INSTRUCTOR', semesterId: 'HK1-2026', courseOfferingId: 'DB202-HK1-2026' },
      { userId: IDS.gv2, role: 'INSTRUCTOR', semesterId: 'HK2-2026', courseOfferingId: 'NT204-HK2-2026' },
      { userId: IDS.gv3, role: 'INSTRUCTOR', semesterId: 'HK1-2026', courseOfferingId: 'AI401-HK1-2026' },
      ...students.flatMap((sv) =>
        offerings.map((o) => ({
          userId: sv.id,
          role: 'STUDENT',
          semesterId: o.semesterId,
          courseOfferingId: o.id,
        })),
      ),
    ];

    for (const sr of scopedRoles) {
      await client.query(
        `INSERT INTO iam_schema.scoped_role_assignments
          (user_id, role, semester_id, course_offering_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, role, semester_id, course_offering_id) DO NOTHING`,
        [sr.userId, sr.role, sr.semesterId, sr.courseOfferingId],
      );
    }

    // Lessons (Bài giảng)
    const lessons = [
      { id: '44444444-4444-4444-8444-444444444401', courseId: 'SE301-HK1-2026', title: 'Chương 1: Kiến trúc Modular Monolith & Bounded Context', content: 'Giới thiệu cách tách module theo nghiệp vụ và giao tiếp qua contracts + EventBus.', key: 'courses/SE301/chuong-1.pdf', order: 1 },
      { id: '44444444-4444-4444-8444-444444444402', courseId: 'DB202-HK1-2026', title: 'Chương 1: Thiết kế lược đồ quan hệ & Chuẩn hóa 3NF', content: 'Các dạng chuẩn 1NF, 2NF, 3NF, BCNF và tối ưu B-Tree Index.', key: 'courses/DB202/chuong-1.pdf', order: 1 },
      { id: '44444444-4444-4444-8444-444444444403', courseId: 'NT204-HK2-2026', title: 'Chương 1: Tổng quan Mạng Máy tính & Mô hình TCP/IP', content: 'Cấu trúc tầng mạng, đóng gói gói tin và phân tích bằng Wireshark.', key: 'courses/NT204/chuong-1.pdf', order: 1 },
      { id: '44444444-4444-4444-8444-444444444404', courseId: 'WB305-HK2-2026', title: 'Chương 1: Xây dựng SPA với React, TypeScript & TailwindCSS', content: 'Kiến trúc component, state management và gọi REST API bảo mật bằng JWT.', key: 'courses/WB305/chuong-1.pdf', order: 1 },
      { id: '44444444-4444-4444-8444-444444444405', courseId: 'AI401-HK1-2026', title: 'Chương 1: Nhập môn Trí tuệ Nhân tạo & Tìm kiếm A*', content: 'Thuật toán tìm kiếm có thông tin và hàm đánh giá heuristic.', key: 'courses/AI401/chuong-1.pdf', order: 1 },
    ];

    for (const l of lessons) {
      await client.query(
        `INSERT INTO course_schema.lessons
          (id, course_offering_id, title, content_markdown, resource_object_key, order_index)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO NOTHING`,
        [l.id, l.courseId, l.title, l.content, l.key, l.order],
      );
    }

    // -------------------------------------------------------------------------
    // 3. ASSIGNMENT SCHEMA: Bài tập mẫu
    // -------------------------------------------------------------------------
    const assignments = [
      { id: '55555555-5555-4555-8555-555555555501', courseId: 'SE301-HK1-2026', semesterId: 'HK1-2026', title: 'Bài tập 1: Thiết kế C4 Model cho UniLMS Modular Monolith', instructions: 'Nộp file PDF sơ đồ Context, Container, Component lên bucket unilms-files.', due: '2026-10-15T23:59:00Z', createdBy: IDS.gv1 },
      { id: '55555555-5555-4555-8555-555555555502', courseId: 'DB202-HK1-2026', semesterId: 'HK1-2026', title: 'Bài tập 1: Chuẩn hóa lược đồ CSDL Quản lý Đào tạo', instructions: 'Thiết kế ERD và script PostgreSQL đạt chuẩn 3NF.', due: '2026-10-20T23:59:00Z', createdBy: IDS.gv2 },
      { id: '55555555-5555-4555-8555-555555555503', courseId: 'WB305-HK2-2026', semesterId: 'HK2-2026', title: 'Bài tập 1: Xây dựng giao diện Đăng nhập SSO + MFA bằng React', instructions: 'Hoàn thiện màn hình đăng nhập hỗ trợ OTP 6 số.', due: '2027-03-15T23:59:00Z', createdBy: IDS.gv1 },
    ];

    for (const a of assignments) {
      await client.query(
        `INSERT INTO assignment_schema.assignments
          (id, course_offering_id, semester_id, title, instructions, max_score, due_date, created_by)
         VALUES ($1, $2, $3, $4, $5, 10.00, $6, $7)
         ON CONFLICT (id) DO NOTHING`,
        [a.id, a.courseId, a.semesterId, a.title, a.instructions, a.due, a.createdBy],
      );
    }

    // -------------------------------------------------------------------------
    // 4. QUIZ SCHEMA: 100 Câu hỏi Ngân hàng đề & 2 Đề thi mẫu — Bảng 5.1
    // -------------------------------------------------------------------------
    const sampleQuestions = JSON.stringify([
      {
        id: 'q1',
        question: 'Trong kiến trúc Modular Monolith, hai module nghiệp vụ nên giao tiếp với nhau qua đâu?',
        options: [
          'Import trực tiếp Repository của module kia',
          'Contracts công khai (contracts/) và EventBus bất đồng bộ',
          'Truy vấn chéo bảng trong database schema của module khác',
          'Biến toàn cục (global variable)',
        ],
        correctIndex: 1,
      },
      {
        id: 'q2',
        question: 'Redis Write-Behind trong phân hệ Thi trực tuyến giúp giải quyết vấn đề gì?',
        options: [
          'Giảm tải ghi đồng thời (burst write) xuống PostgreSQL khi hàng nghìn SV nộp bài',
          'Thay thế hoàn toàn PostgreSQL',
          'Mã hóa mật khẩu người dùng',
          'Tạo Presigned URL cho S3',
        ],
        correctIndex: 0,
      },
    ]);

    await client.query(
      `INSERT INTO quiz_schema.quizzes
        (id, course_offering_id, semester_id, title, duration_minutes, max_attempts, questions)
       VALUES
        ('66666666-6666-4666-8666-666666666601', 'SE301-HK1-2026', 'HK1-2026', 'Kiểm tra giữa kỳ: Modular Monolith & Event-Driven', 45, 1, $1::jsonb),
        ('66666666-6666-4666-8666-666666666602', 'NT204-HK2-2026', 'HK2-2026', 'Trắc nghiệm Chương 3: Giao thức TCP/IP', 30, 2, $1::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [sampleQuestions],
    );

    // Ensure quiz_schema.question_bank exists & seed 100 bank questions across 5 courses
    await client.query(`
      CREATE TABLE IF NOT EXISTS quiz_schema.question_bank (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        course_offering_id VARCHAR(64) NOT NULL,
        prompt TEXT NOT NULL,
        options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        correct_opt VARCHAR(16) NOT NULL,
        difficulty VARCHAR(32) NOT NULL DEFAULT 'MEDIUM',
        points NUMERIC(5,2) NOT NULL DEFAULT 1.00,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const difficulties = ['EASY', 'MEDIUM', 'HARD'];
    for (let i = 1; i <= 100; i += 1) {
      const course = offerings[(i - 1) % offerings.length];
      const diff = difficulties[(i - 1) % difficulties.length];
      const opts = JSON.stringify([
        { id: 'A', text: `Phương án chuẩn kiến trúc A (Câu #${i} - ${course.code})` },
        { id: 'B', text: `Phương án B (Câu #${i})` },
        { id: 'C', text: `Phương án C (Câu #${i})` },
        { id: 'D', text: `Phương án D (Câu #${i})` },
      ]);
      await client.query(
        `INSERT INTO quiz_schema.question_bank
          (id, course_offering_id, prompt, options_json, correct_opt, difficulty, points)
         VALUES ($1, $2, $3, $4::jsonb, 'A', $5, 1.00)
         ON CONFLICT (id) DO NOTHING`,
        [
          questionUuid(i),
          course.id,
          `[Ngân hàng ${course.code} - #${i}] Câu hỏi trắc nghiệm đánh giá năng lực học phần ${course.title}?`,
          opts,
          diff,
        ],
      );
    }

    // -------------------------------------------------------------------------
    // 5. FORUM SCHEMA: Bài viết diễn đàn mẫu
    // -------------------------------------------------------------------------
    await client.query(
      `INSERT INTO forum_schema.topics
        (id, course_offering_id, semester_id, author_id, title, body, is_pinned)
       VALUES
        ('77777777-7777-4777-8777-777777777701', 'SE301-HK1-2026', 'HK1-2026', $1, 'Thảo luận: Chiến lược tách 3 Microservices ở Pha 2 (30.000 SV)', 'Các em hãy phân tích cách tách Core Academic, Assessment & Notification từ Modular Monolith hiện tại.', TRUE),
        ('77777777-7777-4777-8777-777777777702', 'WB305-HK2-2026', 'HK2-2026', $2, 'Hỏi đáp: Upload bài tập trực tiếp lên S3 bằng Presigned URL', 'Thầy ơi, em cấu hình CORS trên SeaweedFS S3 cho method PUT rồi nhưng cần thêm header nào ạ?', FALSE)
       ON CONFLICT (id) DO NOTHING`,
      [IDS.gv1, studentUuid(2)],
    );

    await client.query(
      `INSERT INTO forum_schema.replies (id, topic_id, author_id, body)
       VALUES
        ('88888888-8888-4888-8888-888888888801', '77777777-7777-4777-8777-777777777701', $1, 'Em nghĩ nhờ đã tách sẵn 6 schema PostgreSQL và giao tiếp qua EventBus nên việc tách sang RabbitMQ ở Pha 2 sẽ rất ít phải sửa code nghiệp vụ ạ!')
       ON CONFLICT (id) DO NOTHING`,
      [studentUuid(1)],
    );

    // -------------------------------------------------------------------------
    // 6. NOTIFICATION SCHEMA & INITIAL SECURITY AUDIT LOG
    // -------------------------------------------------------------------------
    await client.query(
      `INSERT INTO notification_schema.notifications (id, user_id, channel, title, message)
       VALUES
        ('99999999-9999-4999-8999-999999999901', $1, 'IN_APP', 'Chào mừng đến với UniLMS HK1-2026', 'Bạn đã được ghi danh vào 5 lớp học phần. Hãy kiểm tra lịch học và hạn nộp bài tập.')
       ON CONFLICT (id) DO NOTHING`,
      [studentUuid(1)],
    );

    await client.query(
      `INSERT INTO iam_schema.security_audit_logs (ip, user_id, endpoint, method, payload, status)
       VALUES ('127.0.0.1', $1, '/scripts/seed', 'SYSTEM', '{"action":"SEED_INITIAL_DATA","semesters":2,"courses":5,"instructors":5,"students":50,"questionBank":100}'::jsonb, 200)`,
      [IDS.admin],
    );

    await client.query('COMMIT');
    console.log('✅ Seed data completed successfully across all 6 PostgreSQL schemas (Bảng 5.1)!');
    console.log('   - Semesters: HK1-2026, HK2-2026');
    console.log('   - Users: 1 Admin, 5 Instructors, 50 Students (password: Ictu@2026)');
    console.log('   - Course Offerings: 5 courses (SE301, DB202, NT204, WB305, AI401) + 100 Question Bank items');

    // -------------------------------------------------------------------------
    // 7. S3 OBJECT STORAGE: Ensure bucket 'unilms-files' & CORS for browser PUT
    //    Non-fatal on Cloud when S3/SeaweedFS is not configured or unreachable.
    // -------------------------------------------------------------------------
    try {
      console.log(`Configuring S3 bucket '${S3_BUCKET}' & CORS at ${S3_ENDPOINT}...`);
      await ensureS3BucketAndCors({
        endpoint: S3_ENDPOINT,
        accessKeyId: S3_ACCESS_KEY,
        secretAccessKey: S3_SECRET_KEY,
        bucket: S3_BUCKET,
        allowedOrigins: ['http://localhost:5173', 'http://localhost:3000'],
      });
      console.log(
        `✅ S3 bucket '${S3_BUCKET}' and CORS (PUT from http://localhost:5173) configured successfully!`,
      );
    } catch (s3Err) {
      console.warn(
        `⚠️  Skipped S3 bucket setup (unreachable at ${S3_ENDPOINT}): ${(s3Err as Error).message}`,
      );
    }
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Seed failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

void seed();
