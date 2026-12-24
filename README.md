# UniLMS — Hệ thống Quản lý Học tập Trực tuyến Đại học

Dự án **UniLMS** được xây dựng theo kiến trúc **Modular Monolith + Event-Driven** (Pha 1: 2.000 sinh viên) và sẵn sàng tiến hóa sang **Selective Microservices** (Pha 2: 30.000 sinh viên — tách 3 dịch vụ độc lập) với độ cô lập dữ liệu theo 6 PostgreSQL schema và cơ chế bảo vệ kiến trúc tự động bằng `dependency-cruiser`.

---

## 1. Kiến trúc Tổng thể & Sơ đồ Ánh xạ Thư mục

- **Pha 1 (Hiện tại — 2.000 SV)**: Một Composition Root duy nhất (`apps/api-monolith`, NestJS + Fastify) tích hợp 6 Bounded Context độc lập (`iam`, `course`, `assignment`, `quiz`, `forum`, `notification`). Các module **tuyệt đối không JOIN chéo schema** và chỉ giao tiếp qua `contracts/` + **Event Bus** (chuyển đổi động `In-Memory` ↔ `RabbitMQ` qua biến môi trường `EVENT_BUS_DRIVER`).
- **Pha 2 (Tiến hóa — 30.000 SV)**: Bóc tách trực tiếp `apps/quiz-service` (đã có mẫu biên dịch tại `apps/quiz-service/` + `deploy/k8s/quiz-service-hpa.yaml` auto-scale 10–20 Pods) mà **không sửa bất kỳ dòng code nào trong `libs/modules/quiz`**.

```text
unilms-workspace/
├── apps/
│   ├── web-client/              # React 19 + TypeScript + TailwindCSS + Vite (Academic LMS UI)
│   ├── api-monolith/            # NestJS + Fastify Adapter (Composition Root Pha 1, Swagger /api/docs)
│   └── quiz-service/            # Mẫu dịch vụ tách độc lập Pha 2 (import trực tiếp libs/modules/quiz)
├── libs/
│   ├── building-blocks/         # Shared Kernel: domain, event-bus (Memory/RabbitMQ), cache (Redis 7),
│   │                            # database (pg), storage (S3 Presigned PUT/SHA-256), resilience, security (JWT/RBAC/Audit)
│   └── modules/                 # 6 Bounded Contexts (mỗi module đủ: contracts, domain, application, infrastructure, api)
│       ├── iam/                 # iam_schema — JWT @ictu.edu.vn, Google OAuth 2.0 (Adapter ACL), MFA OTP 6 số, system_configs, AuditLogs
│       ├── course/              # course_schema — Composite Tree, Tiến độ & Tiên quyết, Redis Cache-Aside (X-Cache)
│       ├── assignment/          # assignment_schema — 16 bước Presigned URL + RabbitMQ + SHA-256 Worker + Anti-IDOR + Rubric
│       ├── quiz/                # quiz_schema — Trộn đề Strategy (giữ thứ tự A-B-C-D), Redis Write-Behind Autosave/Resume, Cron 30s
│       ├── forum/               # forum_schema — Thảo luận, lọc tag, bình chọn, ghim bài, ForumRepliedEvent
│       └── notification/        # notification_schema — Consumer sự kiện đa module + Cron nhắc hạn nộp 24h/2h + SmtpEmailAdapter (Mailpit)
├── scripts/
│   └── seed.ts                  # Nạp dữ liệu mẫu 6 PostgreSQL schemas + tạo bucket S3 & CORS
├── tests/
│   ├── architecture/            # Luật dependency-cruiser (0 circular, 0 cross-module internal import)
│   ├── unit/                    # Bộ Unit Test Jest (Coverage >= 75% tầng Domain/Application)
│   ├── integration/             # Kiểm thử E2E kết nối thật PostgreSQL/Redis/RabbitMQ/S3
│   └── load/                    # k6-submission-spike.js & load-test.ts (Node.js P50/P95/TPS)
└── deploy/
    ├── Dockerfile               # Multi-stage build Backend
    ├── docker-compose.yml       # PostgreSQL 16, Redis 7, RabbitMQ 3.13, SeaweedFS S3 (:9000), Mailpit (:8025), Prometheus (:9090), Grafana (:3001)
    ├── monitoring/              # Prometheus scrape config & Grafana auto-provisioning dashboard ("UniLMS — Observability & NFR Monitor")
    ├── postgres/init-schemas.sql
    ├── rabbitmq/                # Persistent Queue & Dead-Letter Queue (unilms.dlx / unilms.dlq)
    ├── seaweedfs/s3.json        # Quyền truy cập S3 cổng 9000
    └── k8s/quiz-service-hpa.yaml # Kubernetes Deployment + HPA 10–20 Pods (Pha 2)
```

---

## 2. Yêu cầu Môi trường & Cấu hình `.env`

- **Node.js**: `v20+` hoặc `v24+` (kèm `npm 10+`)
- **Docker Desktop**: đang chạy (hỗ trợ `docker compose`)

Sao chép tệp cấu hình mẫu tại thư mục gốc `unilms-workspace/`:

```bash
cp .env.example .env
```

Các biến môi trường chính trong `.env`:

| Biến môi trường | Giá trị mặc định | Mô tả |
| :--- | :--- | :--- |
| `PORT` | `3000` | Cổng chạy `api-monolith` (Swagger: `/api/docs`) |
| `DATABASE_URL` | `postgresql://unilms:unilms_secret@localhost:5432/unilms_db` | PostgreSQL 16 (6 schemas độc lập) |
| `REDIS_URL` | `redis://:unilms_redis_secret@localhost:6379/0` | Redis 7 (Cache-Aside + Write-Behind bài thi) |
| `EVENT_BUS_DRIVER` | `memory` hoặc `rabbitmq` | Chọn `memory` (Pha 1) hoặc `rabbitmq` (Pha 2/Demo Worker) |
| `RABBITMQ_URL` | `amqp://unilms:unilms_rabbit_secret@localhost:5672/unilms` | RabbitMQ 3.13 Management UI (`:15672`) |
| `MINIO_ENDPOINT` | `http://localhost:9000` | SeaweedFS S3-compatible endpoint |
| `MINIO_BUCKET` | `unilms-files` | Bucket lưu bài nộp & học liệu (CORS bật `PUT`) |
| `GOOGLE_CLIENT_ID` | *(tùy chọn)* | Client ID cho Google OAuth 2.0 / OIDC (Adapter ACL) |
| `GOOGLE_ALLOWED_DOMAINS` | `ictu.edu.vn` | Danh sách domain được phép đăng nhập Google |
| `MFA_DEMO_PREVIEW` | `true` | Hiển thị mã OTP thử nghiệm cho Demo khi chưa nối SMTP thật |
| `SMTP_HOST` / `SMTP_PORT` | `localhost` / `1025` | Mailpit SMTP cục bộ (bỏ trống trên Cloud để tự fallback an toàn) |

### Bảng Cổng Dịch vụ Cục bộ (Docker Compose)

| Dịch vụ | Cổng / URL | Ghi chú |
| :--- | :--- | :--- |
| **Web Client (React SPA)** | `http://localhost:5173` | Giao diện Academic LMS + Google OAuth 2.0 + Admin Configs |
| **API Monolith (Fastify)** | `http://localhost:3000` | Swagger `/api/docs`, Health `/api/health`, Metrics `/api/metrics` |
| **PostgreSQL 16** | `localhost:5432` | 6 schemas cô lập (`iam_schema.system_configs`, `security_audit_logs` bất biến) |
| **Redis 7 (AOF 1s)** | `localhost:6379` | Cache-Aside + Write-Behind phòng thi |
| **RabbitMQ Management** | `http://localhost:15672` | Tài khoản `unilms` / `unilms_rabbit_secret` |
| **SeaweedFS S3** | `http://localhost:9000` | Bucket `unilms-files` (Presigned PUT/GET trực tiếp) |
| **Mailpit Web UI / SMTP** | `http://localhost:8025` (`:1025`) | Xem email gửi ra từ `SmtpEmailAdapter` (OTP, nhắc hạn, điểm, test email) |
| **Prometheus UI** | `http://localhost:9090` | Tự scrape `/api/metrics` mỗi 5 giây |
| **Grafana Dashboard** | `http://localhost:3001` | Auto-provision Dashboard *"UniLMS — Observability & NFR Monitor"* (`admin`/`admin` hoặc Viewer ẩn danh) |

---

## 3. Hướng dẫn Khởi chạy Toàn bộ Hệ thống

Mở terminal tại thư mục `unilms-workspace/`:

```bash
# Bước 1: Cài đặt thư viện (chỉ chạy lần đầu)
npm install

# Bước 2: Khởi động hạ tầng Docker (PostgreSQL 16, Redis 7, RabbitMQ 3.13, SeaweedFS S3)
npm run docker:up

# Bước 3: Nạp dữ liệu mẫu vào đủ 6 PostgreSQL schema + tự động tạo bucket S3 & CORS
npm run seed

# Bước 4: Khởi chạy Backend (Terminal 1) -> http://localhost:3000 (Swagger: /api/docs)
npm run dev:api

# Bước 5: Khởi chạy Frontend (Terminal 2) -> http://localhost:5173
npm run dev:web
```

---

## 4. Danh sách Tài khoản Mẫu (Seed Data)

Tất cả tài khoản đều hỗ trợ đăng nhập bằng **Email + Mật khẩu**, nút **"Đăng nhập SSO Trường"** hoặc nút **"Đăng nhập nhanh tài khoản mẫu"** trên màn hình Login:

| Vai trò | Họ và tên | Email (`@ictu.edu.vn`) | Mật khẩu | MFA (OTP 6 số) | Phạm vi Lớp học phần |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **ADMIN** | Quản trị Hệ thống UniLMS | `admin@ictu.edu.vn` | `Ictu@2026` | **Bật** (có Dev Preview) | Toàn hệ thống |
| **INSTRUCTOR** | TS. Nguyễn Văn A | `gv.nguyenvana@ictu.edu.vn` | `Ictu@2026` | **Bật** (có Dev Preview) | `SE301-HK1-2026`, `WB305-HK2-2026` |
| **INSTRUCTOR** | ThS. Trần Thị B | `gv.tranthib@ictu.edu.vn` | `Ictu@2026` | Tắt | `DB202-HK1-2026`, `NT204-HK2-2026` |
| **STUDENT** | Lê Minh Tuấn | `sv01@ictu.edu.vn` | `Ictu@2026` | Tắt | 4 lớp học phần (`HK1-2026`, `HK2-2026`) |
| **STUDENT** | Phạm Thu Hà | `sv02@ictu.edu.vn` | `Ictu@2026` | Tắt | 4 lớp học phần (`HK1-2026`, `HK2-2026`) |
| **STUDENT** | Nguyễn Hoàng Nam | `sv03@ictu.edu.vn` | `Ictu@2026` | Tắt | 4 lớp học phần |
| **STUDENT** | Trần Ngọc Linh | `sv04@ictu.edu.vn` | `Ictu@2026` | Tắt | 4 lớp học phần |
| **STUDENT** | Đỗ Quang Huy | `sv05@ictu.edu.vn` | `Ictu@2026` | Tắt | 4 lớp học phần |

---

## 5. Kịch bản 5 Bước cho Giảng viên Kiểm chứng NFR & Kiến trúc

1. **Bước 1 — Kiểm chứng Hiệu năng Đọc & Redis Cache-Aside (`X-Cache: HIT|MISS`)**:
   - Đăng nhập bằng nút nhanh **Sinh viên (`sv01@ictu.edu.vn`)**, đảm bảo công tắc **Chế độ kiểm thử NFR** ở thanh trái đang bật.
   - Mở lớp **SE301 — Kiến trúc Phần mềm** -> tab **Bài giảng**: lần đầu hiển thị `Cache: MISS`, tải lại hoặc quay lại lớp hiển thị `Cache: HIT` (TTL 5 phút).
   - Thử bấm hoàn thành **Bài 1.2** trước **Bài 1.1** -> hệ thống chặn do chưa hoàn thành bài giảng tiên quyết; hoàn thành **Bài 1.1** -> tiến độ tăng `33%`.

2. **Bước 2 — Kiểm chứng Nộp bài sát Deadline 16 bước (Presigned PUT + SHA-256 + RabbitMQ)**:
   - Tại tab **Bài tập**, chọn một tệp `.pdf` / `.txt` / `.zip` và bấm **Nộp bài (Presigned PUT)**.
   - Trình duyệt tự tính **SHA-256** bằng Web Crypto API -> xin Presigned URL -> tải trực tiếp `PUT` lên SeaweedFS S3 (`:9000`) -> gọi `/confirm` trả ngay **`HTTP 202 Accepted`** kèm **Biên nhận nộp bài** (`SubmissionId`, `SHA-256`, `Server Timestamp`) -> Worker nền đối soát SHA-256 và tự động chuyển trạng thái từ `RECEIVED` sang **`VERIFIED`**.

3. **Bước 3 — Kiểm chứng Thi trực tuyến Redis Write-Behind & Phục hồi khi F5/Mất mạng**:
   - Tại tab **Thi trực tuyến**, bấm **Bắt đầu làm bài** -> chọn các đáp án -> chờ 10 giây thấy dòng trạng thái *"Đã lưu cục bộ & máy chủ lúc HH:mm:ss"* (lưu song song **IndexedDB** và Redis Hash `exam:attempt:{attemptId}`).
   - Bấm **F5 tải lại trang** (hoặc bật chế độ Offline trong DevTools rồi bật lại) -> hệ thống tự động khôi phục nguyên vẹn các đáp án đã chọn và thời gian đếm ngược chuẩn Server (< 5 giây). Bấm **Nộp bài thi** để xem điểm tự động.

4. **Bước 4 — Kiểm chứng Bảo mật Chống IDOR sửa điểm (QAS-5) & NFR Demo Console**:
   - Đăng xuất và đăng nhập nhanh bằng tài khoản **Quản trị viên (`admin@ictu.edu.vn`)** (xác thực OTP 6 số hiển thị sẵn).
   - Chọn mục **Giám sát An ninh & NFR** -> bấm nút **"Giả lập tấn công IDOR sửa điểm bằng tài khoản SV"**.
   - Quan sát phản hồi **`HTTP 403 Forbidden`** (< 500ms), một bản ghi `403` mới xuất hiện ngay trong bảng **`SecurityAuditLogs`** bất biến và chuông thông báo Admin nhận ngay cảnh báo `[CẢNH BÁO BẢO MẬT]`.

5. **Bước 5 — Kiểm chứng Tự động (Kiến trúc, Unit Coverage, Tải & Tách Microservice Pha 2)**:
   Chạy trực tiếp trên Terminal tại thư mục `unilms-workspace/`:
   ```bash
   npm run test:arch                 # 0 phụ thuộc vòng, 0 vi phạm (117 modules, 266 dependencies)
   npm run test:unit -- --coverage   # 4 suites, 20 tests PASS (83.33% Stmts, 84.74% Lines >= 80%)
   npm run build                     # Biên dịch toàn bộ api-monolith + web-client
   npm run build:quiz-service        # Chứng minh biên dịch độc lập apps/quiz-service Pha 2
   npm run test:load                 # Test tải Node.js (hỗ trợ LOAD_BASE_URL, P50/P95 < 1.0s, 0% 5xx)
   ```
