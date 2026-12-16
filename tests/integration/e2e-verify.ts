import assert from 'node:assert/strict';
import { createHash } from 'crypto';

const BASE = 'http://127.0.0.1:3000';

async function api(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
) {
  const headers: Record<string, string> = {
    ...(options.headers ?? {}),
  };
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, headers: res.headers, body: json };
}

async function loginSso(email: string): Promise<string> {
  const res = await api('/api/v1/iam/auth/sso-mock', {
    method: 'POST',
    body: { email },
  });
  assert.equal(res.status, 201, `SSO login failed for ${email}: ${JSON.stringify(res.body)}`);
  if (res.body.requiresMfa) {
    const mfaRes = await api('/api/v1/iam/auth/mfa/verify', {
      method: 'POST',
      body: {
        mfaChallengeId: res.body.mfaChallengeId,
        otpCode: res.body.devOtpPreview,
      },
    });
    assert.equal(mfaRes.status, 201, `MFA verify failed for ${email}`);
    return mfaRes.body.accessToken;
  }
  return res.body.accessToken;
}

async function main(): Promise<void> {
  console.log('=== 1. Health Self-Test, Correlation ID & Auth (Admin, Instructor, Student) ===');
  const health = await api('/api/health');
  assert.equal(health.status, 200);
  assert.ok(health.headers.get('x-correlation-id'), 'Response must include X-Correlation-Id header');
  assert.ok(health.body.services?.postgres && health.body.services?.redis && health.body.services?.rabbitmq && health.body.services?.s3);

  const ready = await api('/api/health/ready');
  assert.equal(ready.status, 200);
  assert.equal(ready.body.ready, true);

  const adminToken = await loginSso('admin@ictu.edu.vn');
  const gv1Token = await loginSso('gv.nguyenvana@ictu.edu.vn');
  const sv1Token = await loginSso('sv01@ictu.edu.vn');
  console.log('✔ Health Self-Test (/api/health & /api/health/ready), X-Correlation-Id, and Auth MFA OK');

  console.log('=== 2. Module COURSE: Redis Cache-Aside (X-Cache: MISS -> HIT) & Prerequisites ===');
  const tree1 = await api('/api/courses/SE301-HK1-2026/tree', { token: sv1Token });
  assert.equal(tree1.status, 200);
  const tree2 = await api('/api/courses/SE301-HK1-2026/tree', { token: sv1Token });
  assert.equal(tree2.status, 200);
  assert.equal(tree2.headers.get('x-cache'), 'HIT', 'Second course tree call must return X-Cache: HIT');

  // Prerequisite enforcement: lesson 2 requires lesson 1
  const badPrereq = await api('/api/courses/SE301-HK1-2026/lessons/les-se301-2/complete', {
    method: 'POST',
    token: sv1Token,
  });
  assert.equal(badPrereq.status, 400, 'Must reject lesson 2 before prerequisite lesson 1');

  const okLesson1 = await api('/api/courses/SE301-HK1-2026/lessons/les-se301-1/complete', {
    method: 'POST',
    token: sv1Token,
  });
  assert.equal(okLesson1.status, 201);
  assert.equal(okLesson1.body.completionPercent, 33);
  console.log(`✔ Course Cache-Aside (1st=${tree1.headers.get('x-cache')}, 2nd=${tree2.headers.get('x-cache')}) & Prerequisite OK`);

  console.log('=== 3. Module ASSIGNMENT: 16-Step Presigned PUT URL + RabbitMQ + SHA-256 Worker ===');
  const sampleFileContent = Buffer.from('UniLMS SE301 C4 Architecture Report - Student SV01');
  const clientSha256 = createHash('sha256').update(sampleFileContent).digest('hex');

  const presign = await api('/api/assignments/aaaa1111-1111-4111-8111-111111111101/presigned-url', {
    method: 'POST',
    token: sv1Token,
    headers: { 'Idempotency-Key': `idem-e2e-${Date.now()}` },
    body: {
      fileName: 'c4-report.pdf',
      contentType: 'application/pdf',
      fileSizeBytes: sampleFileContent.length,
    },
  });
  assert.equal(presign.status, 201, `Presign failed: ${JSON.stringify(presign.body)}`);
  assert.ok(presign.body.presignedUrl.includes('unilms-files'));

  // Direct browser-like PUT to SeaweedFS S3 Presigned URL
  const putRes = await fetch(presign.body.presignedUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/pdf' },
    body: sampleFileContent,
  });
  assert.ok(putRes.ok, `Direct S3 PUT failed with status ${putRes.status}`);

  // Confirm submission -> HTTP 202 Accepted
  const confirm = await api(`/api/submissions/${presign.body.submissionId}/confirm`, {
    method: 'POST',
    token: sv1Token,
    body: { clientSha256 },
  });
  assert.equal(confirm.status, 202, 'Confirm submission must return HTTP 202 Accepted');
  assert.equal(confirm.body.sha256, clientSha256);

  // Wait briefly for RabbitMQ/EventBus worker to verify SHA-256 from SeaweedFS S3
  let finalSubStatus = 'RECEIVED';
  for (let i = 0; i < 20; i += 1) {
    await new Promise((r) => setTimeout(r, 200));
    const subCheck = await api(`/api/submissions/${presign.body.submissionId}`, { token: sv1Token });
    finalSubStatus = subCheck.body.status;
    if (finalSubStatus === 'VERIFIED' || finalSubStatus === 'QUARANTINED') break;
  }
  assert.equal(finalSubStatus, 'VERIFIED', 'Worker must verify SHA-256 and mark submission VERIFIED');
  console.log('✔ Assignment 16-Step Presigned PUT -> HTTP 202 -> Worker SHA-256 VERIFIED');

  console.log('=== 4. Module ASSIGNMENT: QAS-5 Anti-IDOR Grade Tampering Protection ===');
  const idorAttempt = await api('/api/grades/sub-demo-001', {
    method: 'PUT',
    token: sv1Token,
    body: { rawScore: 10 },
  });
  assert.equal(idorAttempt.status, 403, 'Student IDOR grade tampering must return HTTP 403');

  const validRubricGrade = await api('/api/grades/sub-demo-001', {
    method: 'PUT',
    token: gv1Token,
    body: {
      gradingMode: 'RUBRIC',
      rubricCriteria: [
        { name: 'C4 Architecture', weight: 0.6, maxPoints: 10, awardedPoints: 9 },
        { name: 'Presentation', weight: 0.4, maxPoints: 10, awardedPoints: 8 },
      ],
      feedback: 'Tốt!',
    },
  });
  assert.equal(validRubricGrade.status, 200);
  assert.equal(validRubricGrade.body.score, 8.6);
  console.log('✔ Anti-IDOR returned HTTP 403 + Instructor Rubric grading = 8.6/10');

  console.log('=== 5. Module QUIZ: QAS-3 Redis Write-Behind Autosave -> Resume -> Submit ===');
  const started = await api('/api/quizzes/66666666-6666-4666-8666-666666666601/start', {
    method: 'POST',
    token: sv1Token,
  });
  assert.equal(started.status, 201);
  const attemptId = started.body.attemptId;

  const autosaved = await api(`/api/quizzes/${attemptId}/autosave`, {
    method: 'POST',
    token: sv1Token,
    body: { answers: { 'qb-se301-1': 'B', 'qb-se301-2': 'A' } },
  });
  assert.equal(autosaved.status, 201);
  assert.equal(autosaved.body.savedCount, 2);

  const resumed = await api(`/api/quizzes/${attemptId}/resume`, { token: sv1Token });
  assert.equal(resumed.status, 200);
  assert.equal(resumed.body.recoveredFromRedis, true);
  assert.equal(resumed.body.answers['qb-se301-1'], 'B');

  const submitted = await api(`/api/quizzes/${attemptId}/submit`, {
    method: 'POST',
    token: sv1Token,
  });
  assert.equal(submitted.status, 201);
  assert.equal(submitted.body.score, 10);
  console.log('✔ Quiz Redis Write-Behind Autosave -> Instant Resume -> Submit (10/10)');

  console.log('=== 6. Module FORUM, NOTIFICATION & ADMIN DASHBOARD ===');
  const topic = await api('/api/forum/topics', {
    method: 'POST',
    token: sv1Token,
    body: {
      courseOfferingId: 'SE301-HK1-2026',
      semesterId: 'HK1-2026',
      title: 'Hỏi về Redis Write-Behind',
      body: 'Khi nào Cron Job đồng bộ đáp án xuống PostgreSQL ạ?',
      tags: ['redis', 'quiz'],
    },
  });
  assert.equal(topic.status, 201);

  const replied = await api(`/api/forum/topics/${topic.body.id}/replies`, {
    method: 'POST',
    token: gv1Token,
    body: { body: 'Định kỳ 30 giây/lần bằng @Cron và ngay lập tức khi nộp bài em nhé!' },
  });
  assert.equal(replied.status, 201);

  const pinned = await api(`/api/forum/topics/${topic.body.id}/pin`, {
    method: 'PATCH',
    token: gv1Token,
    body: { isPinned: true },
  });
  assert.equal(pinned.status, 200);
  assert.equal(pinned.body.isPinned, true);

  await new Promise((r) => setTimeout(r, 300));
  const svNotifs = await api('/api/notifications/me', { token: sv1Token });
  assert.equal(svNotifs.status, 200);
  assert.ok(svNotifs.body.length >= 3, 'Student must receive notifications from events');

  const adminNotifs = await api('/api/notifications/me', { token: adminToken });
  assert.ok(
    adminNotifs.body.some((n: any) => n.category === 'SECURITY_ALERT'),
    'Admin must receive SECURITY_ALERT notification from IDOR attempt',
  );

  const dashboard = await api('/api/admin/dashboard', { token: adminToken });
  assert.equal(dashboard.status, 200);
  assert.equal(dashboard.body.infrastructure.redisCache.connected, true);

  const auditLogs = await api('/api/admin/audit-logs?status=403', { token: adminToken });
  assert.equal(auditLogs.status, 200);
  assert.ok(auditLogs.body.total >= 1, 'SecurityAuditLogs must contain the 403 IDOR attempt');

  const syncPortal = await api('/api/assignments/SE301-HK1-2026/sync-portal', {
    method: 'POST',
    token: gv1Token,
  });
  assert.equal(syncPortal.status, 201);
  assert.equal(syncPortal.body.portalStatus, 'SYNCED_TO_ICTU_PORTAL');

  const metricsRes = await api('/api/metrics');
  assert.equal(metricsRes.status, 200);
  assert.ok(
    typeof metricsRes.body === 'string' && metricsRes.body.includes('unilms_idor_blocked_total'),
    'GET /api/metrics must expose Prometheus counters',
  );

  console.log('✔ Forum + Notifications + Admin Dashboard + Portal Sync + Prometheus Metrics ALL PASSED!');
  console.log('\n🎉 ALL E2E VERIFICATIONS PASSED 100%!');
}

main().catch((err) => {
  console.error('❌ E2E verification failed:', err);
  process.exit(1);
});
