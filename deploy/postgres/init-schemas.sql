-- =============================================================================
-- UniLMS PostgreSQL Schema Initialization (Modular Monolith - Phase 1)
-- 6 isolated schemas ready for Phase 2 extraction into 3 microservices
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Create 6 bounded-context schemas
CREATE SCHEMA IF NOT EXISTS iam_schema;
CREATE SCHEMA IF NOT EXISTS course_schema;
CREATE SCHEMA IF NOT EXISTS assignment_schema;
CREATE SCHEMA IF NOT EXISTS quiz_schema;
CREATE SCHEMA IF NOT EXISTS forum_schema;
CREATE SCHEMA IF NOT EXISTS notification_schema;

-- =============================================================================
-- IAM SCHEMA
-- =============================================================================
CREATE TABLE IF NOT EXISTS iam_schema.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(255) NOT NULL,
  student_or_staff_code VARCHAR(64) UNIQUE,
  global_role VARCHAR(32) NOT NULL CHECK (global_role IN ('ADMIN', 'INSTRUCTOR', 'STUDENT')),
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_secret VARCHAR(128),
  sso_provider VARCHAR(64),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS iam_schema.scoped_role_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES iam_schema.users(id) ON DELETE CASCADE,
  role VARCHAR(32) NOT NULL CHECK (role IN ('ADMIN', 'INSTRUCTOR', 'STUDENT')),
  semester_id VARCHAR(64) NOT NULL,
  course_offering_id VARCHAR(64) NOT NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, role, semester_id, course_offering_id)
);

CREATE INDEX IF NOT EXISTS idx_scoped_roles_user ON iam_schema.scoped_role_assignments(user_id);
CREATE INDEX IF NOT EXISTS idx_scoped_roles_scope ON iam_schema.scoped_role_assignments(semester_id, course_offering_id);

-- Immutable SecurityAuditLogs table
CREATE TABLE IF NOT EXISTS iam_schema.security_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ip VARCHAR(64) NOT NULL,
  user_id VARCHAR(64),
  endpoint VARCHAR(255) NOT NULL,
  method VARCHAR(16) NOT NULL,
  payload JSONB,
  status INTEGER NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON iam_schema.security_audit_logs(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON iam_schema.security_audit_logs(user_id);

-- Enforce immutability at DB level (append-only)
CREATE OR REPLACE RULE security_audit_logs_no_update AS
  ON UPDATE TO iam_schema.security_audit_logs DO INSTEAD NOTHING;

CREATE OR REPLACE RULE security_audit_logs_no_delete AS
  ON DELETE TO iam_schema.security_audit_logs DO INSTEAD NOTHING;

-- =============================================================================
-- COURSE SCHEMA
-- =============================================================================
CREATE TABLE IF NOT EXISTS course_schema.semesters (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(128) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS course_schema.course_offerings (
  id VARCHAR(64) PRIMARY KEY,
  code VARCHAR(32) NOT NULL,
  title VARCHAR(255) NOT NULL,
  semester_id VARCHAR(64) NOT NULL REFERENCES course_schema.semesters(id),
  instructor_id UUID NOT NULL,
  credits INTEGER NOT NULL DEFAULT 3,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS course_schema.lessons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_offering_id VARCHAR(64) NOT NULL REFERENCES course_schema.course_offerings(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,
  content_markdown TEXT,
  resource_object_key VARCHAR(512),
  order_index INTEGER NOT NULL DEFAULT 1,
  published BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- ASSIGNMENT SCHEMA
-- =============================================================================
CREATE TABLE IF NOT EXISTS assignment_schema.assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_offering_id VARCHAR(64) NOT NULL,
  semester_id VARCHAR(64) NOT NULL,
  title VARCHAR(255) NOT NULL,
  instructions TEXT NOT NULL,
  max_score NUMERIC(5,2) NOT NULL DEFAULT 10.00,
  due_date TIMESTAMPTZ NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assignment_schema.submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL REFERENCES assignment_schema.assignments(id) ON DELETE CASCADE,
  student_id UUID NOT NULL,
  file_object_key VARCHAR(512),
  score NUMERIC(5,2),
  feedback TEXT,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (assignment_id, student_id)
);

-- =============================================================================
-- QUIZ SCHEMA
-- =============================================================================
CREATE TABLE IF NOT EXISTS quiz_schema.quizzes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_offering_id VARCHAR(64) NOT NULL,
  semester_id VARCHAR(64) NOT NULL,
  title VARCHAR(255) NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 45,
  max_attempts INTEGER NOT NULL DEFAULT 1,
  questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS quiz_schema.quiz_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id UUID NOT NULL REFERENCES quiz_schema.quizzes(id) ON DELETE CASCADE,
  student_id UUID NOT NULL,
  answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  score NUMERIC(5,2),
  status VARCHAR(32) NOT NULL DEFAULT 'IN_PROGRESS',
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  submitted_at TIMESTAMPTZ
);

-- =============================================================================
-- FORUM SCHEMA
-- =============================================================================
CREATE TABLE IF NOT EXISTS forum_schema.topics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_offering_id VARCHAR(64) NOT NULL,
  semester_id VARCHAR(64) NOT NULL,
  author_id UUID NOT NULL,
  title VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS forum_schema.replies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  topic_id UUID NOT NULL REFERENCES forum_schema.topics(id) ON DELETE CASCADE,
  author_id UUID NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- NOTIFICATION SCHEMA
-- =============================================================================
CREATE TABLE IF NOT EXISTS notification_schema.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  channel VARCHAR(32) NOT NULL DEFAULT 'IN_APP',
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- SYNC WITH FINAL REPORT (Bảng 3.6 & Hình 11) — Non-destructive idempotent DDL
-- =============================================================================

-- 1. iam_schema additions
ALTER TABLE iam_schema.users ADD COLUMN IF NOT EXISTS sso_sub VARCHAR(128);
ALTER TABLE iam_schema.users ADD COLUMN IF NOT EXISTS student_code VARCHAR(64);
ALTER TABLE iam_schema.users ADD COLUMN IF NOT EXISTS status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE';

CREATE TABLE IF NOT EXISTS iam_schema.user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES iam_schema.users(id) ON DELETE CASCADE,
  role_code VARCHAR(32) NOT NULL CHECK (role_code IN ('ADMIN', 'INSTRUCTOR', 'STUDENT')),
  course_offering_id VARCHAR(64) NOT NULL,
  semester_id VARCHAR(64) NOT NULL DEFAULT 'HK1-2026',
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, role_code, course_offering_id, semester_id)
);

-- 2. course_schema additions (Composite self-referencing learning_modules + progress)
CREATE TABLE IF NOT EXISTS course_schema.learning_modules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_offering_id VARCHAR(64) NOT NULL REFERENCES course_schema.course_offerings(id) ON DELETE CASCADE,
  parent_id UUID REFERENCES course_schema.learning_modules(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,
  node_type VARCHAR(32) NOT NULL DEFAULT 'LESSON' CHECK (node_type IN ('SECTION', 'LESSON')),
  resource_type VARCHAR(32),
  resource_url VARCHAR(512),
  prerequisite_module_id UUID REFERENCES course_schema.learning_modules(id),
  order_index INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS course_schema.learning_progress (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL,
  course_offering_id VARCHAR(64) NOT NULL REFERENCES course_schema.course_offerings(id) ON DELETE CASCADE,
  completed_module_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  completion_pct NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (student_id, course_offering_id)
);

CREATE TABLE IF NOT EXISTS course_schema.learning_module_chunks (
  chunk_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  module_id VARCHAR(128) NOT NULL,
  offering_id VARCHAR(64) NOT NULL,
  source_label VARCHAR(64) NOT NULL,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  normalized_text TEXT NOT NULL,
  content_hash VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_learning_module_chunks_module
  ON course_schema.learning_module_chunks (module_id, chunk_index);

-- 3. assignment_schema additions (deadlines, rubric_json, sha256_hash, idempotency_key, gradebook_entries)
ALTER TABLE assignment_schema.assignments ADD COLUMN IF NOT EXISTS soft_deadline TIMESTAMPTZ;
ALTER TABLE assignment_schema.assignments ADD COLUMN IF NOT EXISTS hard_deadline TIMESTAMPTZ;
ALTER TABLE assignment_schema.assignments ADD COLUMN IF NOT EXISTS rubric_json JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE assignment_schema.submissions ADD COLUMN IF NOT EXISTS semester_id VARCHAR(64);
ALTER TABLE assignment_schema.submissions ADD COLUMN IF NOT EXISTS file_key VARCHAR(512);
ALTER TABLE assignment_schema.submissions ADD COLUMN IF NOT EXISTS sha256_hash VARCHAR(128);
ALTER TABLE assignment_schema.submissions ADD COLUMN IF NOT EXISTS status VARCHAR(32) NOT NULL DEFAULT 'RECEIVED';
ALTER TABLE assignment_schema.submissions ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(128);

CREATE TABLE IF NOT EXISTS assignment_schema.gradebook_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_offering_id VARCHAR(64) NOT NULL,
  semester_id VARCHAR(64) NOT NULL,
  student_id UUID NOT NULL,
  assignment_id UUID REFERENCES assignment_schema.assignments(id) ON DELETE SET NULL,
  score NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  weight_pct NUMERIC(5,2) NOT NULL DEFAULT 100.00,
  synced_to_portal BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. quiz_schema additions (question_bank, matrix_config_json, duration_min, quiz_answers)
CREATE TABLE IF NOT EXISTS quiz_schema.question_bank (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_offering_id VARCHAR(64) NOT NULL,
  prompt TEXT NOT NULL,
  options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  correct_opt VARCHAR(16) NOT NULL,
  difficulty VARCHAR(32) NOT NULL DEFAULT 'MEDIUM',
  points NUMERIC(5,2) NOT NULL DEFAULT 1.00,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE quiz_schema.quizzes ADD COLUMN IF NOT EXISTS matrix_config_json JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE quiz_schema.quizzes ADD COLUMN IF NOT EXISTS duration_min INTEGER NOT NULL DEFAULT 45;

ALTER TABLE quiz_schema.quiz_attempts ADD COLUMN IF NOT EXISTS semester_id VARCHAR(64);
ALTER TABLE quiz_schema.quiz_attempts ADD COLUMN IF NOT EXISTS total_score NUMERIC(5,2);

CREATE TABLE IF NOT EXISTS quiz_schema.quiz_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID NOT NULL REFERENCES quiz_schema.quiz_attempts(id) ON DELETE CASCADE,
  question_id VARCHAR(64) NOT NULL,
  selected_opt VARCHAR(32) NOT NULL,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (attempt_id, question_id)
);

-- 5. forum_schema additions (forum_topics with tags[] + GIN Index, forum_posts, post_votes)
CREATE TABLE IF NOT EXISTS forum_schema.forum_topics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_offering_id VARCHAR(64) NOT NULL,
  semester_id VARCHAR(64) NOT NULL,
  author_id UUID NOT NULL,
  title VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  tags TEXT[] NOT NULL DEFAULT '{}',
  is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_forum_topics_tags_gin ON forum_schema.forum_topics USING GIN (tags);

CREATE TABLE IF NOT EXISTS forum_schema.forum_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  topic_id UUID NOT NULL REFERENCES forum_schema.forum_topics(id) ON DELETE CASCADE,
  author_id UUID NOT NULL,
  body TEXT NOT NULL,
  votes_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS forum_schema.post_votes (
  post_id UUID NOT NULL REFERENCES forum_schema.forum_posts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  vote_type VARCHAR(16) NOT NULL DEFAULT 'UP' CHECK (vote_type IN ('UP', 'DOWN')),
  voted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (post_id, user_id)
);

-- 6. notification_schema additions (outbox_events + deadline_reminders)
CREATE TABLE IF NOT EXISTS notification_schema.outbox_events (
  event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type VARCHAR(128) NOT NULL,
  payload_json JSONB NOT NULL,
  idempotency_key VARCHAR(128) UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS notification_schema.deadline_reminders (
  job_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ref_id VARCHAR(128) NOT NULL,
  remind_type VARCHAR(16) NOT NULL CHECK (remind_type IN ('24h', '2h')),
  trigger_at TIMESTAMPTZ NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- SECURITY & RELIABILITY HARDENING (NFR-06, NFR-09, RSK-01)
-- =============================================================================
ALTER TABLE iam_schema.security_audit_logs ADD COLUMN IF NOT EXISTS user_agent TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_idempotency_key
  ON assignment_schema.submissions (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS assignment_schema.submission_records (
  id VARCHAR(64) PRIMARY KEY,
  assignment_id VARCHAR(64) NOT NULL,
  course_offering_id VARCHAR(64) NOT NULL,
  student_id VARCHAR(64) NOT NULL,
  student_code VARCHAR(64),
  student_name VARCHAR(255),
  student_email VARCHAR(255),
  object_key VARCHAR(512) NOT NULL,
  idempotency_key VARCHAR(255),
  status VARCHAR(32) NOT NULL DEFAULT 'PENDING_UPLOAD',
  client_sha256 VARCHAR(128),
  server_sha256 VARCHAR(128),
  server_timestamp TIMESTAMPTZ,
  is_late BOOLEAN NOT NULL DEFAULT FALSE,
  score NUMERIC(5,2),
  rubric_json JSONB,
  feedback TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_submission_records_idempotency
  ON assignment_schema.submission_records (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS iam_schema.system_configs (
  config_key VARCHAR(128) PRIMARY KEY,
  config_value TEXT NOT NULL,
  category VARCHAR(64) NOT NULL DEFAULT 'OPERATIONS',
  description TEXT NOT NULL DEFAULT '',
  updated_by VARCHAR(128),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO iam_schema.system_configs (config_key, config_value, category, description, updated_by)
VALUES
  ('allowed_email_domain', 'ictu.edu.vn', 'AUTH', 'Tên miền email nhà trường bắt buộc cho đăng nhập mật khẩu/SSO.', 'system'),
  ('google_oauth_enabled', 'true', 'AUTH', 'Bật/tắt đăng nhập bằng tài khoản Google OAuth 2.0 / OIDC.', 'system'),
  ('google_allowed_domains', 'ictu.edu.vn', 'AUTH', 'Danh sách tên miền được phép đăng nhập Google (phân cách bằng dấu phẩy).', 'system'),
  ('mfa_required_for_privileged', 'false', 'AUTH', 'Bắt buộc xác thực MFA OTP 6 số cho Giảng viên và Quản trị viên.', 'system'),
  ('max_upload_size_mb', '15', 'SUBMISSION', 'Dung lượng tối đa (MB) cho mỗi tệp bài nộp của sinh viên.', 'system'),
  ('allowed_file_extensions', '.pdf,.docx,.zip,.txt,.ts,.java,.py', 'SUBMISSION', 'Danh sách đuôi tệp được phép nộp bài (phân cách bằng dấu phẩy).', 'system'),
  ('reminder_hours_before', '24,2', 'NOTIFICATION', 'Các mốc giờ trước hạn nộp bài để gửi nhắc hạn tự động (VD: 24,2).', 'system'),
  ('smtp_enabled', 'true', 'NOTIFICATION', 'Bật/tắt gửi email thông báo tự động qua SMTP Adapter.', 'system'),
  ('maintenance_mode', 'false', 'OPERATIONS', 'Bật chế độ bảo trì hệ thống (tạm dừng thao tác ghi của người dùng).', 'system')
ON CONFLICT (config_key) DO NOTHING;

-- Schema-isolated DB roles (RSK-01: prevent accidental cross-schema SQL JOINs in production)
-- Default 'unilms' superuser remains intact for local development and seed scripts.
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT * FROM (VALUES
      ('iam_app',          'iam_schema'),
      ('course_app',       'course_schema'),
      ('assignment_app',   'assignment_schema'),
      ('quiz_app',         'quiz_schema'),
      ('forum_app',        'forum_schema'),
      ('notification_app', 'notification_schema')
    ) AS t(role_name, schema_name)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = rec.role_name) THEN
      EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', rec.role_name, rec.role_name || '_secret');
    END IF;
    EXECUTE format('REVOKE ALL ON SCHEMA public FROM %I', rec.role_name);
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I', rec.schema_name, rec.role_name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO %I', rec.schema_name, rec.role_name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', rec.schema_name, rec.role_name);
  END LOOP;
END
$$;
