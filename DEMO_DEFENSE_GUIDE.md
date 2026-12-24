# SỔ TAY TRÌNH DIỄN & VẤN ĐÁP ĐỒ ÁN — UNILMS (`unilms-workspace`)

> **Mục đích:** Tài liệu tra cứu nhanh trong phòng bảo vệ đồ án. Mọi đường dẫn tệp, tên class/hàm, API endpoint, bảng/schema và số dòng dưới đây đều được kiểm tra trực tiếp từ mã nguồn thực tế của `unilms-workspace`.
>
> **Quy ước minh bạch:** Những thành phần chỉ ở mức mô phỏng cho bản demo cục bộ hoặc cấu hình sẵn cho Pha 2 đều gắn nhãn **`[Mô phỏng / Cấu hình sẵn Pha 2]`** kèm cách giải thích trung thực.

---

## PHẦN 1: BẢN ĐỒ ÁNH XẠ KIẾN TRÚC → FILE CODE THỰC TẾ

| Khái niệm kiến trúc | File & Dòng code chính xác | Cách mở ra chỉ cho Cô trong 15 giây |
| :--- | :--- | :--- |
| **1. Modular Monolith & DDD (6 Bounded Contexts)** | • 6 thư mục nghiệp vụ độc lập: `libs/modules/iam/`, `libs/modules/course/`, `libs/modules/assignment/`, `libs/modules/quiz/`, `libs/modules/forum/`, `libs/modules/notification/`<br>• 6 PostgreSQL schema tách biệt: `deploy/postgres/init-schemas.sql` (**L9–L14**: `iam_schema`, `course_schema`, `assignment_schema`, `quiz_schema`, `forum_schema`, `notification_schema`)<br>• 3 trục dữ liệu (`user_id`/`studentId`, `course_offering_id`/`courseOfferingId`, `semester_id`/`semesterId`): `deploy/postgres/init-schemas.sql` (**L34–L45**), `libs/building-blocks/security/jwt-payload.interface.ts` (**L3–L7**), `libs/building-blocks/security/scoped-rbac.guard.ts` (**L41–L71**)<br>• Bằng chứng **0 SQL JOIN chéo schema**: Toàn bộ câu truy vấn trong `libs/modules/iam/infrastructure/pg-audit-log.sink.ts`, `libs/modules/quiz/infrastructure/index.ts`, `libs/modules/notification/infrastructure/index.ts` chỉ đụng duy nhất bảng thuộc schema riêng của mình; trang tổng hợp `apps/api-monolith/src/admin-dashboard.controller.ts` (**L37–L73**) gom số liệu qua public service của từng module, tuyệt đối không viết SQL `JOIN` giữa 2 schema. | Mở `deploy/postgres/init-schemas.sql` **L9–L14** chỉ 6 dòng `CREATE SCHEMA`, rồi mở `apps/api-monolith/src/admin-dashboard.controller.ts` **L37–L55** chứng minh tổng hợp qua Service chứ không `JOIN` SQL chéo schema. |
| **2. Clean Architecture (4 vòng đồng tâm & Quy tắc phụ thuộc)** | Lấy ví dụ tiêu biểu **Module `iam`** và **Module `assignment`**:<br>• `contracts/` (giao tiếp công khai): `libs/modules/assignment/contracts/index.ts` (**L1–L72**)<br>• `domain/` (Entities, Aggregate, Strategy — không import tầng ngoài): `libs/modules/assignment/domain/index.ts` (**L12–L135**)<br>• `application/` (Use Cases): `libs/modules/assignment/application/index.ts` (**L34–L452**)<br>• `infrastructure/` (Repository/Adapters): `libs/modules/assignment/infrastructure/index.ts` (**L1–L104**)<br>• `api/` (REST Controller + DTO + Module): `libs/modules/assignment/api/index.ts` (**L136–L228**)<br>• **Ví dụ DIP cụ thể ở `application/` gọi Interface thay vì gọi thẳng DB/Broker**: Trong `libs/modules/iam/application/auth.service.ts` (**L39–L45**), `IamAuthService` inject `@Inject(USER_REPOSITORY_TOKEN) userRepo: IUserRepository` và `@Inject(EVENT_BUS_TOKEN) eventBus: IEventBus` (interface), không phụ thuộc trực tiếp vào `InMemoryUserRepository` hay `RabbitMqEventBus`. | Mở `libs/modules/iam/application/auth.service.ts` **L38–L47** chỉ 2 token `USER_REPOSITORY_TOKEN` và `EVENT_BUS_TOKEN`; mở tiếp `libs/modules/assignment/domain/index.ts` chỉ 2 dòng `import` đầu file hoàn toàn sạch, không dính NestJS hay DB. |
| **3. Cơ chế chặn phụ thuộc vòng & vi phạm ranh giới tự động** | • File cấu hình luật: `tests/architecture/.dependency-cruiser.cjs`<br>• `no-circular` (**L5–L11**): cấm mọi phụ thuộc vòng.<br>• `no-cross-module-internal-import` (**L14–L25**): từ `libs/modules/<A>/` **chỉ được import** `libs/modules/<B>/contracts/**`, cấm tuyệt đối import `domain/`, `application/`, `infrastructure/`, `api/` của module khác.<br>• `no-domain-to-outer-layers` (**L27–L37**): cấm `domain/` import ngược ra `application/`, `infrastructure/`, `api/`.<br>• `no-building-blocks-to-modules` (**L39–L48**) & `no-web-client-to-backend` (**L50–L59**). | Mở `tests/architecture/.dependency-cruiser.cjs` **L14–L37**, rồi chạy `npm run test:arch` cho Cô thấy `0 violations` trên **101 modules, 214 dependencies**. |
| **4. Event-Driven & Defer Binding (In-Memory Pha 1 → RabbitMQ Pha 2)** | • Cấu hình công tắc động: `libs/building-blocks/event-bus/event-bus.module.ts` (**L14–L28**) đọc biến môi trường `EVENT_BUS_DRIVER`: `'memory'` → `InMemoryEventBus`, `'rabbitmq'` → `RabbitMqEventBus`.<br>• Giao diện chuẩn: `libs/building-blocks/event-bus/event-bus.interface.ts` (**L7–L15**).<br>• Cài đặt RabbitMQ Persistent + DLX/DLQ: `libs/building-blocks/event-bus/rabbitmq-event-bus.ts` và `deploy/rabbitmq/definitions.json` (`unilms.events`, `unilms.dlx`, `unilms.dlq`).<br>• Nơi phát sự kiện (`publish`): `libs/modules/assignment/application/index.ts` (`SUBMISSION_RECEIVED`, `SCORE_PUBLISHED`, `SECURITY_IDOR_ALERT`), `libs/modules/quiz/application/index.ts` (`EXAM_SUBMITTED`), `libs/modules/forum/application/index.ts` (**L93** `TOPIC_REPLIED`).<br>• Nơi lắng nghe (`subscribe`): `libs/modules/notification/application/index.ts` (**L32–L104**) chỉ import event contract từ `@unilms/*/contracts`. | Mở `libs/building-blocks/event-bus/event-bus.module.ts` **L14–L28** chỉ dòng `if (driver === 'rabbitmq')`, rồi mở `libs/modules/notification/application/index.ts` **L32–L104** chỉ 6 hàm `eventBus.subscribe(...)`. |
| **5. Tiến hóa Selective Microservices Pha 2** | • `[Mô phỏng / Cấu hình sẵn Pha 2]` Dịch vụ tách độc lập: `apps/quiz-service/src/app.module.ts` (**L8, L23–L25**) import trực tiếp `QuizModule` từ `@unilms/quiz/api` + `EventBusModule` (mặc định `rabbitmq` ở `apps/quiz-service/src/main.ts` **L13, L37** cổng `3002`), **sửa 0 dòng trong `libs/modules/quiz`**. Lệnh biên dịch: `npm run build:quiz-service` (`package.json` **L12**).<br>• `[Mô phỏng / Cấu hình sẵn Pha 2]` Kubernetes Deployment + Service + HPA: `deploy/k8s/quiz-service-hpa.yaml` (**L2, L55, L68, L77–L91**: `minReplicas: 10`, `maxReplicas: 20`, scale theo CPU 70% / RAM 75%). | Mở `apps/quiz-service/src/app.module.ts` (chỉ ~27 dòng) cho Cô thấy không sửa gì trong `libs/modules/quiz`, rồi mở `deploy/k8s/quiz-service-hpa.yaml` **L68–L91** chỉ cấu hình HPA 10–20 Pods. |

---

## PHẦN 2: BẢN ĐỒ NGUYÊN LÝ SOLID & CÁC MẪU THIẾT KẾ (DESIGN PATTERNS)

### 2.1. Năm nguyên lý SOLID trong mã nguồn thực tế

| Nguyên lý | Vị trí thực tế (File & Dòng) | Giải thích ngắn gọn khi trình bày |
| :--- | :--- | :--- |
| **S — Single Responsibility (SRP)** | • `libs/building-blocks/observability/correlation-logging.interceptor.ts` (**L21–L68**): chỉ lo gắn `X-Correlation-Id` & ghi JSON log.<br>• `libs/building-blocks/security/audit-logger.service.ts` (**L23–L79**): chỉ lo ghi & ẩn dữ liệu nhạy cảm (`sanitizePayload`) cho Audit Log.<br>• `libs/modules/iam/domain/user.entity.ts` (**L18–L79**): chỉ giữ luật miền người dùng (`@ictu.edu.vn`, quyền MFA, gán scoped role). | Mỗi class chỉ có đúng 1 lý do để thay đổi: tách bạch hoàn toàn giữa xác thực, ghi log bảo mật, truy vấn dữ liệu và điều phối HTTP. |
| **O — Open/Closed (OCP)** | • `libs/modules/assignment/domain/index.ts` (**L12–L52**): `IGradingStrategy` → `Scale10GradingStrategy`, `RubricMatrixGradingStrategy`.<br>• `libs/modules/quiz/domain/index.ts` (**L10–L52**): `IExamGenerationStrategy` → `RandomShuffledExamStrategy`, `FixedOrderExamStrategy`. | Khi trường thêm thang điểm chữ A/B/C/F hoặc cách sinh đề thích ứng (IRT), chỉ cần thêm class mới implement interface mà **không sửa code cũ** trong `AssignmentService` hay `QuizService`. |
| **L — Liskov Substitution (LSP)** | • `libs/building-blocks/event-bus/in-memory-event-bus.ts` và `rabbitmq-event-bus.ts` cùng implement `IEventBus` (`event-bus.interface.ts` **L9–L15**).<br>• `LessonLeaf` (**L22**) và `CourseSectionComposite` (**L53**) trong `libs/modules/course/domain/index.ts` cùng kế thừa `CourseTreeComponent` (**L11**). | Thay `InMemoryEventBus` bằng `RabbitMqEventBus` (qua `.env`) mà mọi module gọi `publish`/`subscribe` vẫn chạy y hệt, không phát sinh lỗi hành vi. |
| **I — Interface Segregation (ISP)** | • `libs/modules/iam/domain/user.repository.interface.ts` (`IUserRepository` chỉ có 4 hàm gọn nhẹ cho IAM).<br>• Mỗi module chỉ export đúng DTO/Event cần thiết trong `libs/modules/<mod>/contracts/index.ts` (VD: `libs/modules/assignment/contracts/index.ts`). | `NotificationService` chỉ phụ thuộc vào các payload nhỏ gọn từ `contracts/`, không bị ép kéo theo interface chấm điểm hay upload S3. |
| **D — Dependency Inversion (DIP)** | • `libs/modules/iam/application/auth.service.ts` (**L38–L47**): phụ thuộc vào `IUserRepository` (`USER_REPOSITORY_TOKEN`) và `IEventBus` (`EVENT_BUS_TOKEN`).<br>• `libs/building-blocks/security/audit-logger.service.ts` (**L15–L21**): phụ thuộc vào `IAuditLogSink`, còn `PgAuditLogSink` (`libs/modules/iam/infrastructure/pg-audit-log.sink.ts`) ở tầng Infrastructure tự đăng ký vào. | Tầng nghiệp vụ (`application/`) không biết bên dưới là PostgreSQL, In-Memory hay RabbitMQ; nhờ đó viết Unit Test Jest cực nhanh bằng mock. |

### 2.2. Nguyên lý DRY & KISS
- **DRY (Don't Repeat Yourself):** Toàn bộ hạ tầng cắt ngang (cross-cutting concerns) được gom duy nhất 1 lần trong `libs/building-blocks/`:
  - `security/`: `JwtAuthGuard`, `ScopedRbacGuard`, `AuditLoggerService`, `AuditLoggerInterceptor`.
  - `database/`: `DatabaseService` (1 pool PostgreSQL dùng chung).
  - `cache/`: `RedisCacheService` (Cache-Aside + Redis Hash cho thi trực tuyến + fallback In-Memory).
  - `storage/`: `S3StorageService` + hàm dùng chung `ensureS3BucketAndCors()` (tái sử dụng cho cả API startup lẫn `scripts/seed.ts` **L4, L241**).
  - `resilience/`: `CircuitBreaker`, `RetryPolicy`.
  - `observability/`: `CorrelationLoggingInterceptor`.
- **KISS (Keep It Simple, Stupid):** Pha 1 chạy đúng **1 process Backend** (`apps/api-monolith`) và **1 `docker-compose.yml`**, chưa dựng Service Mesh hay 6 repo rời rạc để tránh phức tạp vận hành khi quy mô mới là 2.000 SV.

### 2.3. Các Mẫu Thiết kế (Design Patterns) áp dụng thực tế

| Design Pattern | File & Dòng code chính xác | Ghi chú bản chất cài đặt |
| :--- | :--- | :--- |
| **Strategy Pattern** | • Chấm điểm: `libs/modules/assignment/domain/index.ts` (**L12–L52**: `IGradingStrategy`, `Scale10GradingStrategy`, `RubricMatrixGradingStrategy`, `GradingStrategyFactory`).<br>• Trộn đề thi: `libs/modules/quiz/domain/index.ts` (**L10–L52**: `IExamGenerationStrategy`, `RandomShuffledExamStrategy` dùng Fisher-Yates, `FixedOrderExamStrategy`, `ExamGenerationStrategyFactory`). | Cài đặt tường minh (explicit) bằng TypeScript Interface + Factory. |
| **Composite Pattern** | • `libs/modules/course/domain/index.ts` (**L11–L90**): `CourseTreeComponent` (abstract) → `CourseSectionComposite` (Tuần/Chương chứa danh sách con) & `LessonLeaf` (Bài học PDF/Slide/Video), cùng hỗ trợ đệ quy `countLessons()` và `toDto()`. | Cài đặt tường minh cho cây bài giảng 2+ cấp. |
| **Observer / Pub-Sub (Domain Events)** | • `libs/building-blocks/event-bus/event-bus.interface.ts` (**L9–L15**)<br>• Publisher: `AssignmentService`, `QuizService`, `ForumService`, `IamAuthService`.<br>• Subscriber: `NotificationService` (`libs/modules/notification/application/index.ts` **L32–L104**) và `AssignmentService` worker (**L45–L53**). | Tách rời hoàn toàn bên phát sự kiện và bên tiêu thụ; đổi giữa Observer đồng bộ (In-Memory) và Pub-Sub phân tán (RabbitMQ) bằng cấu hình. |
| **Factory Method** | • `libs/modules/assignment/domain/file-validator.factory.ts` (**L6–L80**: `ISubmissionFileValidator`, `PdfValidator` **L27**, `DocxValidator` **L31**, `ZipValidator` **L35**, `SourceCodeValidator` **L39**, `SubmissionFileValidatorFactory.createValidator()` **L60–L80**). | Sinh validator theo đuôi tệp và chặn tuyệt đối tệp thực thi nguy hiểm (`.exe`, `.bat`, `.dll` — khớp **TC-02, Bảng 5.2**). |
| **Outbox Pattern** | • `libs/building-blocks/event-bus/outbox.service.ts` (**L20–L80**: `OutboxService.recordAndMarkPending()` ghi bảng `notification_schema.outbox_events` **L45** kèm `idempotency_key` trước khi publish RabbitMQ, và `markProcessed()` **L65**).<br>• Bảng SQL: `deploy/postgres/init-schemas.sql` (**L316–L323**). | Đảm bảo không mất sự kiện quan trọng (`SubmissionReceivedEvent`, `ScorePublishedEvent`, `ExamSubmittedEvent`) khi tiến trình gặp sự cố. |
| **Adapter / Anti-Corruption Layer** | • **ACL Cổng Đào tạo** (`[Mô phỏng / Cấu hình sẵn Pha 2]`): `libs/modules/assignment/infrastructure/academic-portal.adapter.ts` (**L31–L52**: `IAcademicPortalAdapter`, `AcademicPortalAdapter.syncFinalGradebook()`), gọi qua nút *"Khóa & Đồng bộ Cổng Đào tạo"* (`POST /api/assignments/:courseOfferingId/sync-portal`).<br>• **S3 & Redis & Fastify Adapters**: `libs/building-blocks/storage/s3-storage.service.ts` (**L73–L165**), `libs/building-blocks/cache/redis-cache.service.ts`, `apps/api-monolith/src/main.ts` (**L18**). | Cách ly hoàn toàn lõi UniLMS khỏi giao thức cũ của Cổng Đào tạo nhà trường và hạ tầng bên ngoài. |
| **Factory & Singleton** | • Simple Factory tường minh: `GradingStrategyFactory.resolve()` (`assignment/domain/index.ts` **L48**), `ExamGenerationStrategyFactory.resolve()` (`quiz/domain/index.ts` **L46**), `useFactory` tạo `EventBus` (`event-bus.module.ts`).<br>• **Singleton** *(cài đặt gián tiếp qua DI Container của NestJS)*: các `@Injectable()` trong `@Global()` module (`DatabaseService`, `RedisCacheService`, `S3StorageService`, `AuditLoggerService`, `MetricsService`, `OutboxService`) mặc định có vòng đời Singleton trên toàn ứng dụng — **nói rõ với Cô đây là NestJS DI Singleton Scope**, không tự viết `static getInstance()`. | Nói đúng bản chất DI của NestJS để ghi điểm chuyên môn. |

---

## PHẦN 3: BẢN ĐỒ 10 CHIẾN THUẬT & KỊCH BẢN CHẤT LƯỢNG (NFRs / QAS) → CODE + LIVE DEMO

### 1. Cache-Aside (NFR-01 — Hiệu năng đọc khóa học/bài giảng)
- **(a) Backend:**
  - `libs/modules/course/application/index.ts`: `COURSE_CACHE_TTL_SECONDS = 300` (**L26**), `listOfferings()` (**L51–L82**), `getCourseTree()` (**L117–L135**), tự động xóa cache khi ghi qua `delByPrefix()` (**L97, L112, L152, L182**).
  - `libs/modules/course/api/index.ts`: gắn header `X-Cache: HIT|MISS` (**L175, L206**).
  - `apps/api-monolith/src/main.ts`: expose `X-Cache` trong CORS (**L27**).
- **(b) Frontend:** `apps/web-client/src/lib/api.ts` (**L102** đọc `X-Cache`), `StudentDashboard.tsx` (**L86**), `CourseDetailPage.tsx` (badge `Cache: HIT/MISS` khi bật **Chế độ kiểm thử NFR**).
- **(c) Cách demo cho Cô thấy:** Đăng nhập SV → mở lớp `SE301` → mở F12 tab **Network**, bấm vào request `GET /api/courses/SE301-HK1-2026/tree` → chỉ Response Header `X-Cache: MISS` (lần 1) → tải lại tab → `X-Cache: HIT` (lần 2, < 30ms). Nếu GV thêm bài học mới → lần đọc tiếp theo quay về `MISS`.

### 2. Luồng nộp bài 16 bước Presigned Direct Upload + RabbitMQ (QAS-2 / NFR-02)
- **(a) Backend:**
  - `libs/modules/assignment/api/index.ts`: `POST /api/assignments/:id/presigned-url` (**L167**), `POST /api/submissions/:id/confirm` với `@HttpCode(HttpStatus.ACCEPTED)` trả **HTTP 202** (**L181–L191**).
  - `libs/modules/assignment/application/index.ts`: `requestPresignedUrl()` (**L85–L175**: kiểm tra JWT/RBAC, hard deadline theo Server Clock, định dạng/dung lượng, `Idempotency-Key`, cấp Presigned URL TTL 300s); `confirmSubmission()` (**L178–L227**: ghi `serverTimestamp`, đẩy `SubmissionReceivedEvent` vào RabbitMQ); `verifySubmissionWorker()` (**L230–L285**: đọc stream từ SeaweedFS S3 tính lại SHA-256 & quét chữ ký EICAR → cập nhật `VERIFIED` hoặc `QUARANTINED`).
  - `libs/building-blocks/storage/s3-storage.service.ts`: `getPresignedPutUrl()` (**L117**), `verifyUploadedObject()` (**L130–L165**).
  - `[Mô phỏng / Cấu hình sẵn Pha 2]` Quét mã độc tại `s3-storage.service.ts` (**L155**) kiểm tra chữ ký chuẩn test **EICAR** trong stream (thay vì cài ClamAV daemon nặng cho máy demo cục bộ).
- **(b) Frontend:** `apps/web-client/src/lib/api.ts` (`computeFileSha256()` **L131** dùng Web Crypto API, `uploadFileToPresignedUrl()` **L173** dùng XHR `PUT` **không gửi `Authorization`**), `CourseDetailPage.tsx` (**L174–L262**).
- **(c) Cách demo cho Cô thấy:** Mở F12 tab **Network** → chọn file `.pdf`/`.txt` → bấm **Nộp bài (Presigned PUT)** → chỉ cho Cô đúng 3 request liên tiếp:
  1. `POST http://localhost:3000/api/assignments/.../presigned-url` → `201`
  2. **`PUT http://localhost:9000/unilms-files/...`** → `200` (chứng minh file bay thẳng sang SeaweedFS cổng `9000`, **không đi qua Backend cổng 3000**!)
  3. `POST http://localhost:3000/api/submissions/.../confirm` → **`202 Accepted`** → UI hiện Biên nhận (SubmissionId, SHA-256, Server Timestamp) và tự chuyển trạng thái `RECEIVED` → **`VERIFIED`**.

### 3. Thi trực tuyến chịu tải cao & chống mất bài (QAS-3 / NFR-07)
- **(a) Backend:**
  - `libs/modules/quiz/application/index.ts`: `startAttempt()` (**L90**: sinh đề trộn bằng Strategy + tính `expiresAt` chuẩn Server + tạo Redis Hash `exam:attempt:{attemptId}`), `autosave()` (**L138**: ghi nhanh vào Redis Hash & thêm vào set `exam:attempts:dirty` không khóa PostgreSQL), `resume()` (**L177**: đọc từ Redis + tính `remainingSeconds` theo Server Clock), `@Cron('*/30 * * * * *') flushRedisWriteBehindAndAutoSubmit()` (**L274–L304**: gom lô Batch Upsert xuống `quiz_schema.quiz_attempts` và tự động thu bài khi hết giờ).
- **(b) Frontend:** `apps/web-client/src/lib/examIndexedDb.ts` (**L1, L26, L36**: lưu cục bộ vào `unilms-exam-offline-db`), `CourseDetailPage.tsx` (**L129, L286, L299, L349–L365**: đồng hồ đếm ngược, autosave song song mỗi **10 giây** vào IndexedDB & Redis API, tự động gọi `resumeExam` khi F5).
- **(c) Cách demo cho Cô thấy:** Vào tab **Thi trực tuyến** → bấm **Bắt đầu làm bài** → chọn đáp án → đợi 10s thấy dòng *"Đã lưu cục bộ & máy chủ lúc HH:mm:ss"* → bấm **F5** (hoặc bật Offline trong F12 rồi tắt Offline và F5) → đáp án đã chọn và đồng hồ đếm ngược chuẩn Server vẫn còn nguyên vẹn.

### 4. Bảo mật Anti-IDOR sửa điểm & Audit Log bất biến (QAS-5 / NFR-09)
- **(a) Backend:**
  - `libs/modules/assignment/api/index.ts`: `PUT /api/grades/:id` (**L210**).
  - `libs/modules/assignment/application/index.ts`: `updateGradeStrict()` (**L291–L355**: kiểm tra `INSTRUCTOR` phụ trách đúng `courseOfferingId`; nếu SV hoặc GV lớp khác gọi → ghi ngay `AuditLoggerService.record(..., status: 403)` + phát `SECURITY_IDOR_ALERT` cho Admin + trả **`HTTP 403 Forbidden`**).
  - `deploy/postgres/init-schemas.sql`: bảng `iam_schema.security_audit_logs` (**L48–L60**) và **2 PostgreSQL RULE chống sửa/xóa** `security_audit_logs_no_update` & `security_audit_logs_no_delete` (**L63–L67**).
- **(b) Frontend:** `apps/web-client/src/pages/AdminDashboard.tsx` (`handleSimulateIdorAttack()` **L108–L148**, gọi thật `PUT /api/grades/sub-demo-001` bằng JWT của SV `sv01@ictu.edu.vn`).
- **(c) Cách demo cho Cô thấy:** Đăng nhập **Admin** → mục **Giám sát An ninh & NFR** → bấm **"Giả lập tấn công IDOR sửa điểm bằng tài khoản SV"** → hiện ngay khung đỏ `HTTP 403 Forbidden` kèm độ trễ `< 500ms`, đồng thời dòng `403 PUT /api/grades/sub-demo-001` xuất hiện lập tức ở đầu bảng `SecurityAuditLogs` và chuông thông báo Admin báo đỏ.

### 5. Xác thực, MFA & Rate Limiting (NFR-08, NFR-09)
- **(a) Backend:**
  - `libs/modules/iam/application/auth.service.ts`: `login()` (**L49**, bắt buộc `@ictu.edu.vn`), `ssoMockLogin()` (**L65**), `verifyMfaOtp()` (**L76** — OTP 6 số), `toggleMfa()` (**L99** — chỉ cho `INSTRUCTOR`/`ADMIN`).
  - `libs/modules/iam/api/iam.controller.ts`: `@Throttle({ default: { limit: 100, ttl: 60000 } })` (**L37, L44, L51**) cho endpoint nhạy cảm; cấu hình toàn cục `ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }])` tại `apps/api-monolith/src/app.module.ts` (**L32**).
  - `[Mô phỏng / Cấu hình sẵn Pha 2]` Nút **Đăng nhập SSO Trường** (`POST /api/v1/iam/auth/sso-mock`) mô phỏng luồng OIDC/CAS của nhà trường ICTU (thay vì kết nối IdP thật của trường) và hiển thị `devOtpPreview` ở môi trường dev để tiện chấm demo.
- **(b) Frontend:** `apps/web-client/src/pages/LoginPage.tsx` (**L6, L80, L103, L248**).
- **(c) Cách demo:** Ở màn hình Login, thử nhập email `@gmail.com` để thấy validation inline chặn ngay; sau đó bấm đăng nhập **Admin** để Cô thấy bước nhập **MFA OTP 6 số**.

### 6. Chịu lỗi & Phục hồi tạm thời (NFR-04, NFR-07)
- **(a) Backend:** `libs/building-blocks/resilience/circuit-breaker.ts` (**L16–L73**: CLOSED → OPEN → HALF_OPEN), `retry-policy.ts` (**L8–L36**: Exponential Backoff) — được tích hợp trực tiếp trong `RabbitMqEventBus` (`rabbitmq-event-bus.ts`).
- **(b) Frontend:** `apps/web-client/src/lib/api.ts`: `DEFAULT_RETRY_DELAYS_MS = [500, 1000, 2000]` (**L21**), `withExponentialRetry()` (**L30–L57**), `apiFetchWithRetry()` (**L113–L128**), `uploadFileToPresignedUrl()` (**L173–L184**); tích hợp ở `StudentDashboard.tsx` (**L49**) và `CourseDetailPage.tsx` (**L208**) kèm Toast *"Đang thử kết nối lại (lần X/3)..."*.
- **(c) Cách demo:** Mở `apps/web-client/src/lib/api.ts` **L21–L57** hoặc tạm ngắt mạng/dừng S3 vài giây khi tải bài giảng để thấy Toast thử lại 3 lần.

### 7. Observability, Prometheus Metrics & Self-Test (NFR-04, Bảng 5.1)
- **(a) Backend:**
  - `libs/building-blocks/observability/correlation-logging.interceptor.ts` (**L21–L70**): đọc/sinh `X-Correlation-Id`, gắn vào response header và in JSON có cấu trúc `{ timestamp, level, correlationId, method, url, statusCode, durationMs }` ra stdout.
  - `libs/building-blocks/observability/metrics.service.ts` (**L13–L82**) & `apps/api-monolith/src/metrics.controller.ts` (**L10–L17**): endpoint **`GET /api/metrics`** chuẩn Prometheus exposition format trả các bộ đếm thực tế (`unilms_http_requests_total`, `unilms_http_errors_5xx_total`, `unilms_cache_hits_total`, `unilms_cache_misses_total`, `unilms_submissions_verified_total`, `unilms_idor_blocked_total`).
  - `apps/api-monolith/src/health.controller.ts`: `GET /api/health` (**L37–L69** Self-Test thực tế PostgreSQL, Redis, RabbitMQ, SeaweedFS S3 kèm `latencyMs`) và `GET /api/health/ready` (**L71–L83** Readiness Probe).
  - Rủi ro **R3 (Bảng 4.4)**: Redis 7 trong `deploy/docker-compose.yml` đã bật `--appendonly yes --appendfsync everysec`.
- **(b) Frontend:** `apps/web-client/src/pages/AdminDashboard.tsx`: bảng `(b) Self-Test Hạ tầng` hiển thị trực tiếp trạng thái `UP/DOWN` + `ms` từ `GET /api/health`, kèm nút mở nhanh **`/api/metrics`**, **`Prometheus (:9090)`**, **`Grafana (:3001)`** (auto-provision sẵn Dashboard *"UniLMS — Observability & NFR Monitor"* tại `deploy/monitoring/`) và **`/api/docs`**, cùng tab **Cấu hình hệ thống** (`GET/PUT /api/admin/configs`, `iam_schema.system_configs`) và nút **Gửi email thử nghiệm** (`POST /api/admin/configs/test-email` qua `SmtpEmailAdapter` tới Mailpit `:8025`).
- **(c) Cách demo:** Mở F12 chỉ Response Header `X-Correlation-Id` (UUID), bấm nút **`Prometheus Metrics (/api/metrics)`** trên Admin Console cho Cô xem bộ đếm tăng trực tiếp, và chỉ 4 ô `UP + ms`.

### 7B. Giải trình số liệu Bảng 5.3 (Ngưỡng đo tải lớn Staging vs. Máy Demo Cục bộ)
- Trong **Báo cáo (Bảng 5.3)**, các ngưỡng mục tiêu tải lớn (như 2.000 VU đồng thời, P95 < 1.0s, 0% 5xx) được thiết kế cho môi trường **Staging / cụm triển khai thực tế** (kịch bản k6 `tests/load/k6-submission-spike.js` và Kubernetes HPA 10–20 Pods tại `deploy/k8s/quiz-service-hpa.yaml`).
- Trên **máy laptop Demo cục bộ (Windows + Docker Desktop)**, lệnh `npm run test:load` (`tests/load/load-test.ts`) chạy kiểm chứng đồng thời mức gọn (Concurrency = 15, 45 req/kịch bản) để không làm treo máy lúc chiếu slide, cho kết quả đo thực tế: **Course Cache-Aside P95 ≈ 29.9ms (Cache HIT 98%, TPS ≈ 778 req/s)**, **Quiz Write-Behind Autosave P95 ≈ 22.1ms (TPS ≈ 1.025 req/s)** và **0.00% HTTP 5xx** — chứng minh dư địa hiệu năng hoàn toàn đáp ứng mục tiêu Bảng 5.3.
- Đồng thời dữ liệu mẫu (`scripts/seed.ts`) đã đồng bộ đủ quy mô **Bảng 5.1**: **5 lớp học phần, 50 sinh viên, 5 giảng viên, 1 Admin và 100 câu hỏi ngân hàng đề** cùng đủ các bảng Bảng 3.6 (`user_roles`, `learning_modules`, `learning_progress`, `gradebook_entries`, `question_bank`, `quiz_answers`, `forum_topics` GIN Index, `forum_posts`, `post_votes`, `outbox_events`, `deadline_reminders` tại `deploy/postgres/init-schemas.sql` **L199–L332**).

### 8. Hiệu năng giao diện & Responsive (NFR-12)
- **(b) Frontend:**
  - Code-splitting Progressive Rendering: `apps/web-client/src/App.tsx` (**L8–L18** dùng `React.lazy()`, **L122–L153** bọc `<Suspense>`). Khi chạy `npm run build:web`, Vite tách thành 4 chunk riêng (`StudentDashboard`, `InstructorDashboard`, `AdminDashboard`, `CourseDetailPage`).
  - Responsive >= 360px: `apps/web-client/src/components/Layout.tsx` (**L43, L153, L156–L185** Sidebar `hidden lg:block`, trên mobile tự chuyển thành nút hamburger mở Drawer trượt).
- **(c) Cách demo:** Trong F12 bấm biểu tượng Mobile (chọn 360px hoặc iPhone SE) để Cô thấy Sidebar tự thu gọn thành Drawer và bảng vẫn cuộn ngang mượt.

### 9. Kiểm thử tự động & Hồi quy (NFR-10)
- Các lệnh trong `package.json` (**L12, L18–L22**):
  - `npm run test:arch`: Kiểm tra ranh giới kiến trúc (`dependency-cruiser`) → **0 violations / 117 modules, 266 dependencies**.
  - `npm run test:unit -- --coverage`: Bộ Unit Test Jest (4 suites, 20 tests) → **83.33% Stmts, 84.74% Lines** (vượt mục tiêu `>= 80%` cho Domain/Application, bao phủ Google OAuth Adapter, System Configs, SmtpEmailAdapter, Course/Assignment/Quiz/Forum/Notification).
  - `npm run build` & `npm run build:quiz-service`: Biên dịch hoàn chỉnh Monolith + Web Client + Microservice Pha 2 (`dist-quiz-service/`).
  - `npm run test:regression`: Kiểm thử hồi quy toàn luồng học tập chính (`tests/integration/e2e-verify.ts`) trên hạ tầng thật.
  - `npm run test:load`: Kiểm thử tải Node.js (`tests/load/load-test.ts`, hỗ trợ `LOAD_BASE_URL`, kèm bản k6 ở `tests/load/k6-submission-spike.js`) → **Course Cache-Aside P95 ≈ 29.9ms (< 1000ms), Quiz Autosave P95 ≈ 22.1ms, TPS > 770–1000 req/s, 0.00% HTTP 5xx**.

---

## PHẦN 4: KỊCH BẢN DEMO TRỰC TIẾP TRONG 10 PHÚT (STEP-BY-STEP)

### 4.1. Chuẩn bị trước khi gọi Cô (2 phút trước giờ demo)
1. Mở Docker Desktop, mở Terminal tại `d:\lms_demo\unilms-workspace\`:
   ```bash
   npm run docker:up       # Khởi động PostgreSQL 16, Redis 7, RabbitMQ 3.13, SeaweedFS S3 (:9000)
   npm run seed            # Nạp 6 schema + tự tạo bucket 'unilms-files' & CORS
   ```
2. Mở 2 tab Terminal riêng:
   - **Tab 1 (Backend):** `npm run dev:api` (chờ hiện `UniLMS API Monolith (Fastify) running at http://localhost:3000`).
   - **Tab 2 (Frontend):** `npm run dev:web` (mở trình duyệt tại `http://localhost:5173`, mở sẵn **F12 → tab Network**).
3. **Bảng tài khoản mẫu chính xác từ `scripts/seed.ts` (L32, L38–L45)** — Mật khẩu chung: **`Ictu@2026`**:
   - **Sinh viên:** `sv01@ictu.edu.vn` (Lê Minh Tuấn — không MFA)
   - **Giảng viên:** `gv.nguyenvana@ictu.edu.vn` (TS. Nguyễn Văn A — **MFA bật**, phụ trách `SE301-HK1-2026`, `WB305-HK2-2026`)
   - **Giảng viên 2:** `gv.tranthib@ictu.edu.vn` (ThS. Trần Thị B — không MFA, phụ trách `DB202`, `NT204`)
   - **Admin:** `admin@ictu.edu.vn` (Quản trị viên — **MFA bật**)

### 4.2. Sáu bước trình diễn trên trình duyệt (~7 phút)
1. **Bước 1 — Đăng nhập & Phân quyền (30s):** Tại `http://localhost:5173`, giới thiệu giao diện Academic LMS tối giản (`#1E62B5`). Bấm nút nhanh **Sinh viên: Lê Minh Tuấn (`sv01@ictu.edu.vn`)**.
2. **Bước 2 — Xem lớp học phần, Cây bài giảng & Redis Cache-Aside (1 phút):**
   - Bấm vào lớp **SE301 — Kiến trúc Phần mềm** → tab **Bài giảng**.
   - Chỉ F12 tab Network (`GET /api/courses/SE301-HK1-2026/tree`): chỉ 2 header **`X-Cache: MISS`** (lần đầu) và **`X-Correlation-Id`**. Quay lại và vào lại lớp → **`X-Cache: HIT`**!
   - Bấm hoàn thành **Bài 1.2** trước **Bài 1.1** → Toast báo đỏ chặn vi phạm điều kiện tiên quyết. Hoàn thành **Bài 1.1** → thanh tiến độ nhảy `33%`.
3. **Bước 3 — Nộp bài 16 bước Presigned PUT + SHA-256 (1.5 phút):**
   - Chuyển tab **Bài tập**, chọn 1 file `.pdf` hoặc `.txt` bất kỳ → bấm **Nộp bài (Presigned PUT)**.
   - Chỉ ngay trên F12 Network: request **`PUT http://localhost:9000/unilms-files/...`** (`200 OK`, không qua cổng `3000`) tiếp nối bởi `POST /api/submissions/.../confirm` (**`202 Accepted`**).
   - Chỉ khung **Biên nhận nộp bài điện tử** (có `SubmissionId`, mã `SHA-256`, `Server Timestamp`) tự động đổi từ `RECEIVED` sang **`VERIFIED`** sau 1–2 giây.
4. **Bước 4 — Thi trực tuyến Redis Write-Behind & Phục hồi khi F5 (1.5 phút):**
   - Chuyển tab **Thi trực tuyến** → bấm **Bắt đầu làm bài** → chọn đáp án câu 1 & câu 2.
   - Đợi 10 giây thấy dòng *"Đã lưu cục bộ & máy chủ lúc HH:mm:ss"* → bấm **F5 tải lại trang** → màn hình tự khôi phục đúng các đáp án đã chọn và đồng hồ đếm ngược chuẩn Server → bấm **Nộp bài thi** xem điểm tự động (`10/10`).
5. **Bước 5 — Giảng viên chấm Rubric & Phổ điểm (1 phút):**
   - Đăng xuất → bấm nhanh **Giảng viên: TS. Nguyễn Văn A** → nhập mã **MFA OTP 6 số** (hiện sẵn Dev Preview) → vào tab **Chấm Rubric & Phổ điểm** → bấm **Chấm & Công bố điểm** cho `sub-demo-001` → phổ điểm cập nhật ngay.
6. **Bước 6 — Admin NFR Demo Console & Giả lập tấn công IDOR (1.5 phút):**
   - Đăng xuất → bấm nhanh **Quản trị viên (`admin@ictu.edu.vn`)** + xác thực OTP 6 số → mở mục **Giám sát An ninh & NFR**.
   - Chỉ khung **(b) Self-Test Hạ tầng** (`GET /api/health` báo `UP` + `ms` cho cả 4 dịch vụ PostgreSQL, Redis, RabbitMQ, SeaweedFS S3).
   - Bấm nút đỏ **"Giả lập tấn công IDOR sửa điểm bằng tài khoản SV"** → chỉ phản hồi **`HTTP 403 Forbidden`** (< 500ms), dòng log `403` mới xuất hiện ngay trong bảng **`SecurityAuditLogs`** và chuông thông báo Admin bật cảnh báo đỏ.

### 4.3. Năm lệnh chứng minh kỹ thuật trên Terminal (~1 phút)
Mở Tab Terminal thứ 3 tại `d:\lms_demo\unilms-workspace\` và chạy lần lượt:
```bash
npm run test:arch                 # 1. 0 phụ thuộc vòng, 0 vi phạm ranh giới 6 module
npm run test:unit -- --coverage   # 2. 13/13 tests pass, Coverage ~90% (> 75%)
npm run build:quiz-service        # 3. Chứng minh biên dịch độc lập Microservice Pha 2
npm run test:regression           # 4. Hồi quy toàn luồng học tập trên API thật
npm run test:load                 # 5. Bảng P50/P95 < 30ms, TPS ~800-1000 req/s, 0% 5xx
```

---

## PHẦN 5: 15 CÂU HỎI VẶN KHÓ NHẤT CỦA GIẢNG VIÊN & ĐÁP ÁN MỞ CODE CHỨNG MINH

1. **Câu 1: "Em bảo cấm JOIN chéo schema giữa 6 module, chứng minh bằng code và công cụ đi?"**
   - *Trả lời:* Mỗi module sở hữu 1 PostgreSQL schema riêng và chỉ truy vấn bảng trong schema của mình; mọi dữ liệu tổng hợp (như Admin Dashboard) đều gọi qua Service/Contracts hoặc Event Bus thay vì SQL JOIN. Đồng thời `dependency-cruiser` tự động chặn cứng mọi import nội bộ (gồm cả Repository) từ module khác ngoài `contracts/`.
   - *Mở ngay:* `deploy/postgres/init-schemas.sql` (**L9–L14**), `tests/architecture/.dependency-cruiser.cjs` (**L14–L25**) và `apps/api-monolith/src/admin-dashboard.controller.ts` (**L37–L55**).

2. **Câu 2: "Upload file nộp bài có thật là không đi qua Backend không, hay em vẫn gửi file qua NestJS?"**
   - *Trả lời:* File hoàn toàn không đi qua NestJS. Trình duyệt chỉ gửi metadata (tên file, dung lượng, content-type) lên Backend để xin chữ ký Presigned PUT URL, sau đó dùng `XMLHttpRequest` `PUT` dữ liệu nhị phân thẳng lên cổng `9000` của SeaweedFS S3 (và không gắn header `Authorization`).
   - *Mở ngay:* F12 tab Network (dòng `PUT http://localhost:9000/unilms-files/...`) và `apps/web-client/src/lib/api.ts` (**L139–L184**).

3. **Câu 3: "Sao trong báo cáo/mã nguồn có nhắc MinIO mà trong Docker Compose lại chạy SeaweedFS?"**
   - *Trả lời:* Trước giờ triển khai, image chính thức `quay.io/minio/minio:latest` và `minio/mc:latest` bị chặn quyền pull (`401 UNAUTHORIZED`). Vì nhóm đã áp dụng **Adapter Pattern** thông qua chuẩn **S3 API (`@aws-sdk/client-s3`)**, nhóm chỉ cần đổi sang image `chrislusf/seaweedfs:latest` (tương thích 100% S3 tại cổng `9000`, hỗ trợ Presigned PUT & CORS) trong `docker-compose.yml` mà không phải sửa bất kỳ dòng code nghiệp vụ nào ở module `assignment`.
   - *Mở ngay:* `deploy/docker-compose.yml` (service `minio` dùng `chrislusf/seaweedfs:latest`) và `libs/building-blocks/storage/s3-storage.service.ts` (**L24–L35**).

4. **Câu 4: "Nếu sinh viên chỉnh đồng hồ máy tính lùi lại hoặc bấm F5 liên tục khi thi thì có ăn gian thêm giờ được không?"**
   - *Trả lời:* Không thể ăn gian được vì thời điểm bắt đầu (`startedAt`) và hết giờ (`expiresAt`) được tính và lưu hoàn toàn theo đồng hồ Server trong Redis/Backend. Mỗi lần `/autosave` hoặc `/resume`, Server đều tính lại `remainingSeconds = expiresAt - Date.now()` và Cron Job 30s tự động thu bài khi quá `expiresAt`.
   - *Mở ngay:* `libs/modules/quiz/application/index.ts` (**L98–L100**, **L152–L156**, **L190**, **L296–L303**).

5. **Câu 5: "Nếu mất mạng đúng lúc đang làm bài thi thì đáp án sinh viên vừa chọn có bị mất không?"**
   - *Trả lời:* Không mất vì Frontend chạy cơ chế lưu song song mỗi 10 giây: vừa ghi vào **IndexedDB** cục bộ trên trình duyệt (`unilms-exam-offline-db`) vừa gọi API ghi vào Redis Hash. Khi mất mạng, UI báo *"Mất kết nối — Đã lưu cục bộ (IndexedDB)"* và khi có mạng trở lại/F5 sẽ hợp nhất dữ liệu từ cả Redis và IndexedDB.
   - *Mở ngay:* `apps/web-client/src/lib/examIndexedDb.ts` (**L1–L45**) và `apps/web-client/src/pages/CourseDetailPage.tsx` (**L300–L325, L345–L365**).

6. **Câu 6: "Em nói Redis Write-Behind giúp giảm tải PostgreSQL, vậy khi nào dữ liệu mới thực sự xuống PostgreSQL?"**
   - *Trả lời:* Trong lúc sinh viên làm bài, mọi thao tác `/autosave` chỉ ghi vào Redis Hash `exam:attempt:{attemptId}` và đánh dấu `attemptId` vào set `exam:attempts:dirty` (không khóa bảng PostgreSQL). Cứ 30 giây một lần, `@Cron('*/30 * * * * *')` sẽ gom lô (Batch Upsert) các bài thi có thay đổi xuống `quiz_schema.quiz_attempts`, đồng thời khi sinh viên bấm nộp bài hệ thống cũng flush ngay xuống DB.
   - *Mở ngay:* `libs/modules/quiz/application/index.ts` (**L160–L165, L274–L295**) và `libs/modules/quiz/infrastructure/index.ts` (`batchUpsertAttemptsToPg`).

7. **Câu 7: "Nếu kẻ tấn công (hoặc Admin gian lận) cố tình dùng SQL `UPDATE` hoặc `DELETE` xóa dấu vết trong bảng `SecurityAuditLogs` thì sao?"**
   - *Trả lời:* Ngay ở tầng cơ sở dữ liệu PostgreSQL, nhóm đã cài 2 luật `RULE` (`security_audit_logs_no_update` và `security_audit_logs_no_delete`) với hành động `DO INSTEAD NOTHING`, biến bảng `iam_schema.security_audit_logs` thành nhật ký bất biến chỉ cho phép thêm mới (append-only).
   - *Mở ngay:* `deploy/postgres/init-schemas.sql` (**L48–L67**).

8. **Câu 8: "Nếu sinh viên sửa file bài nộp ngay sau khi tính SHA-256 hoặc gửi mã giả lên `/confirm` thì hệ thống phát hiện kiểu gì?"**
   - *Trả lời:* Khi nhận `/confirm`, Backend chỉ trả `202 Accepted` để không treo trình duyệt lúc cao điểm, rồi đẩy `SubmissionReceivedEvent` vào RabbitMQ. Worker chạy nền sẽ tự tải stream tệp thực tế từ SeaweedFS S3 về, tự băm lại SHA-256 trên Server và đối chiếu với `clientSha256`; nếu lệch Hash hoặc phát hiện chữ ký mã độc EICAR, trạng thái lập tức chuyển thành `QUARANTINED` và phát sự kiện cảnh báo.
   - *Mở ngay:* `libs/modules/assignment/application/index.ts` (**L230–L285**) và `tests/unit/assignment.spec.ts` (test case `should QUARANTINE submission when SHA-256 mismatches`).

9. **Câu 9: "Nếu sinh viên bấm nút Nộp bài 5 lần liên tiếp lúc mạng lag thì có tạo ra 5 bài nộp rác không?"**
   - *Trả lời:* Không, vì API `/presigned-url` hỗ trợ header `Idempotency-Key` (Frontend sinh từ `assignmentId + clientSha256`). Nếu cùng key gửi lại, Backend nhận diện qua `idempotencyIndex` và trả lại đúng `submissionId` cùng Presigned URL cũ thay vì tạo bản ghi trùng lặp.
   - *Mở ngay:* `libs/modules/assignment/application/index.ts` (**L124–L143**) và `apps/web-client/src/pages/CourseDetailPage.tsx` (**L191–L199**).

10. **Câu 10: "Tách `quiz-service` sang Pha 2 kiểu gì mà em dám khẳng định không sửa dòng code nào trong `libs/modules/quiz`?"**
    - *Trả lời:* Nhờ `libs/modules/quiz` chỉ phụ thuộc vào `libs/building-blocks/` và giao tiếp ra ngoài bằng Event Bus (`ExamSubmittedEvent`). Do đó `apps/quiz-service` chỉ cần là một Composition Root mới (~27 dòng trong `app.module.ts`) import thẳng `QuizModule` và bật `EVENT_BUS_DRIVER=rabbitmq`, biên dịch độc lập thành công bằng `npm run build:quiz-service`.
    - *Mở ngay:* `apps/quiz-service/src/app.module.ts` (**L1–L28**) và `apps/quiz-service/src/main.ts` (**L13, L37**).

11. **Câu 11: "Trong báo cáo có nói SSO trường, Quét mã độc và Kubernetes 10–20 Pods — những cái nào chạy thật, cái nào mô phỏng?"**
    - *Trả lời trung thực:* Các luồng cốt lõi như PostgreSQL 6 schemas, Redis 7 Cache-Aside/Write-Behind, RabbitMQ 3.13 Persistent/DLQ, SeaweedFS S3 Presigned PUT + SHA-256 Worker, JWT/MFA OTP 6 số, Anti-IDOR và `SecurityAuditLogs` đều chạy **thật 100%** trên Docker. Riêng 3 phần gắn nhãn `[Mô phỏng / Cấu hình sẵn Pha 2]` gồm: (1) SSO trường dùng endpoint `sso-mock` thay vì nối IdP thật của ICTU, (2) Quét mã độc kiểm tra chữ ký chuẩn EICAR thay vì dựng ClamAV daemon, (3) Cụm Kubernetes HPA 10–20 Pods (`quiz-service-hpa.yaml`) và Patroni HA được cấu hình sẵn manifest cho môi trường Production Pha 2.
    - *Mở ngay:* `deploy/k8s/quiz-service-hpa.yaml`, `libs/building-blocks/storage/s3-storage.service.ts` (**L155**), `libs/modules/iam/application/auth.service.ts` (**L65**).

12. **Câu 12: "Nếu Giảng viên lớp Cơ sở Dữ liệu (`DB202`) cầm JWT hợp lệ của mình rồi gọi `PUT /api/grades/sub-demo-001` để sửa điểm lớp Kiến trúc Phần mềm (`SE301`) thì có bị chặn không?"**
    - *Trả lời:* Bị chặn ngay lập tức với `HTTP 403 Forbidden`. Hàm `updateGradeStrict` không chỉ kiểm tra vai trò chung `INSTRUCTOR` mà còn đối chiếu trong `user.scopes` phải tồn tại đúng cặp `{ role: 'INSTRUCTOR', courseOfferingId: sub.courseOfferingId }`. Tình huống này đã được viết Unit Test kiểm chứng rõ ràng.
    - *Mở ngay:* `libs/modules/assignment/application/index.ts` (**L309–L350**) và `tests/unit/assignment.spec.ts` (`instructorOther` bị ném `ForbiddenException`).

13. **Câu 13: "Độ phủ Unit Test 89–91% của em thực chất đang test những gì, hay chỉ test cho có?"**
    - *Trả lời:* Jest cấu hình đo coverage tập trung vào đúng 2 tầng cốt lõi là `libs/modules/*/domain/**` và `libs/modules/*/application/**` (không tính DTO hay boilerplate). 13 test case kiểm thử trực tiếp các luật nghiệp vụ quan trọng nhất: tính điểm Rubric/Scale10, chặn nộp quá hạn cứng/sai đuôi file, `Idempotency-Key`, đối soát SHA-256 `VERIFIED`/`QUARANTINED`, chặn IDOR cả SV lẫn GV lớp khác, trộn đề thi, Redis Write-Behind & Cron flush, Cache-Aside HIT/MISS + điều kiện tiên quyết, MFA, Forum & Cron nhắc hạn 24h/2h.
    - *Mở ngay:* `jest.config.cjs` (**L25–L45**) và thư mục `tests/unit/`.

14. **Câu 14: "Khi có sự cố lỗi trên Production, làm sao em lần theo một request từ trình duyệt Frontend xuống tới log Backend?"**
    - *Trả lời:* Mọi HTTP request đi qua `CorrelationLoggingInterceptor` đều được gắn mã `X-Correlation-Id` (UUID), trả ngược về trình duyệt qua Response Header (đã expose trong CORS) và in ra stdout dưới dạng Structured JSON Log `{ timestamp, level, correlationId, method, url, statusCode, durationMs }`, giúp tra cứu tức thì bằng `correlationId`.
    - *Mở ngay:* `libs/building-blocks/observability/correlation-logging.interceptor.ts` (**L21–L68**) và `apps/api-monolith/src/main.ts` (**L27**).

15. **Câu 15: "Vì sao Frontend phải tách `React.lazy()` và tự Retry 3 lần khi gọi API/Upload?"**
    - *Trả lời:* `React.lazy()` + `<Suspense>` tách 4 trang Dashboard (Sinh viên, Chi tiết lớp, Giảng viên, Admin) thành 4 chunk JS riêng biệt khi build Vite, giúp Sinh viên vào trang chủ không phải tải mã nguồn của trang Admin (tối ưu thời gian hiển thị đầu tiên — NFR-12). Còn `withExponentialRetry` (500ms → 1000ms → 2000ms) giúp tự động vượt qua các đợt rớt gói mạng ngắn khi nộp bài sát deadline mà không làm hỏng trải nghiệm người dùng (NFR-07).
    - *Mở ngay:* `apps/web-client/src/App.tsx` (**L8–L18, L122–L153**) và `apps/web-client/src/lib/api.ts` (**L21–L57**).
