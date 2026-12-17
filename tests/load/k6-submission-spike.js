import http from 'k6/http';
import crypto from 'k6/crypto';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const server5xxRate = new Rate('server_5xx_rate');
const courseReadLatency = new Trend('course_cache_read_ms');
const quizAutosaveLatency = new Trend('quiz_autosave_ms');
const submissionConfirmLatency = new Trend('submission_confirm_ms');

const BASE_URL = __ENV.API_BASE_URL || 'http://localhost:3000';
const ASSIGNMENT_ID = __ENV.K6_ASSIGNMENT_ID || 'aaaa1111-1111-4111-8111-111111111101';
const READ_VUS = Number(__ENV.K6_READ_VUS || 50);        // Set K6_READ_VUS=1000 for Staging 1.000 CCU
const AUTOSAVE_VUS = Number(__ENV.K6_AUTOSAVE_VUS || 40);
const SUBMIT_RPS = Number(__ENV.K6_SUBMIT_RPS || 10);    // Set K6_SUBMIT_RPS=300 for Staging 300 TPS

export const options = {
  scenarios: {
    course_read_spike: {
      executor: 'ramping-vus',
      startVUs: Math.min(5, READ_VUS),
      stages: [
        { duration: '15s', target: Math.ceil(READ_VUS * 0.6) },
        { duration: '30s', target: READ_VUS },
        { duration: '15s', target: 0 },
      ],
      exec: 'courseReadScenario',
    },
    exam_autosave_spike: {
      executor: 'ramping-vus',
      startVUs: Math.min(5, AUTOSAVE_VUS),
      stages: [
        { duration: '15s', target: Math.ceil(AUTOSAVE_VUS * 0.6) },
        { duration: '30s', target: AUTOSAVE_VUS },
        { duration: '15s', target: 0 },
      ],
      exec: 'examAutosaveScenario',
    },
    assignment_submission_spike: {
      executor: 'ramping-arrival-rate',
      startRate: Math.max(1, Math.floor(SUBMIT_RPS * 0.2)),
      timeUnit: '1s',
      preAllocatedVUs: Math.max(10, Math.min(200, SUBMIT_RPS)),
      maxVUs: Math.max(30, SUBMIT_RPS * 2),
      stages: [
        { duration: '15s', target: Math.max(2, Math.floor(SUBMIT_RPS * 0.5)) },
        { duration: '30s', target: SUBMIT_RPS },
        { duration: '15s', target: 0 },
      ],
      exec: 'assignmentSubmissionScenario',
    },
  },
  thresholds: {
    course_cache_read_ms: ['p(95)<1000'],    // NFR-01: P95 < 1.0s
    quiz_autosave_ms: ['p(95)<1000'],        // QAS-3: Redis Write-Behind fast autosave
    submission_confirm_ms: ['p(95)<2500'],   // NFR-02 / QAS-2: P95 nộp bài < 2.5s
    server_5xx_rate: ['rate==0'],            // 0% HTTP 5xx errors
  },
};

export function setup() {
  const loginRes = http.post(
    `${BASE_URL}/api/v1/iam/auth/sso-mock`,
    JSON.stringify({ email: 'sv01@ictu.edu.vn' }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  const token = loginRes.json('accessToken');

  const startRes = http.post(
    `${BASE_URL}/api/quizzes/66666666-6666-4666-8666-666666666601/start`,
    null,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  return {
    token,
    attemptId: startRes.json('attemptId'),
  };
}

export function courseReadScenario(data) {
  const res = http.get(`${BASE_URL}/api/courses/SE301-HK1-2026/tree`, {
    headers: { Authorization: `Bearer ${data.token}` },
  });
  courseReadLatency.add(res.timings.duration);
  server5xxRate.add(res.status >= 500);
  check(res, {
    'course tree status 200': (r) => r.status === 200,
    'has X-Cache header': (r) => Boolean(r.headers['X-Cache'] || r.headers['x-cache']),
  });
  sleep(0.3);
}

export function examAutosaveScenario(data) {
  const res = http.post(
    `${BASE_URL}/api/quizzes/${data.attemptId}/autosave`,
    JSON.stringify({
      answers: { 'qb-se301-1': 'B', 'qb-se301-2': 'A' },
    }),
    {
      headers: {
        Authorization: `Bearer ${data.token}`,
        'Content-Type': 'application/json',
      },
    },
  );
  quizAutosaveLatency.add(res.timings.duration);
  server5xxRate.add(res.status >= 500);
  check(res, {
    'autosave accepted': (r) => r.status === 201 || r.status === 200,
  });
  sleep(0.5);
}

export function assignmentSubmissionScenario(data) {
  const payloadText = `UniLMS k6 submission payload vu=${__VU} iter=${__ITER} ts=${Date.now()}`;
  const clientSha256 = crypto.sha256(payloadText, 'hex');
  const idempotencyKey = `k6-${__VU}-${__ITER}-${Date.now()}`;

  // Step 1: Request Presigned PUT URL
  const presignRes = http.post(
    `${BASE_URL}/api/assignments/${ASSIGNMENT_ID}/presigned-url`,
    JSON.stringify({
      fileName: `k6-report-${__VU}-${__ITER}.txt`,
      contentType: 'text/plain',
      fileSizeBytes: payloadText.length,
    }),
    {
      headers: {
        Authorization: `Bearer ${data.token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
    },
  );
  server5xxRate.add(presignRes.status >= 500);
  if (presignRes.status !== 201 && presignRes.status !== 200) {
    return;
  }

  const submissionId = presignRes.json('submissionId');
  const presignedUrl = presignRes.json('presignedUrl');

  // Step 2: Direct PUT to SeaweedFS S3 (NO Authorization header!)
  const putRes = http.put(presignedUrl, payloadText, {
    headers: { 'Content-Type': 'text/plain' },
  });
  server5xxRate.add(putRes.status >= 500);

  // Step 3: Confirm submission -> RabbitMQ -> HTTP 202 Accepted
  const confirmRes = http.post(
    `${BASE_URL}/api/submissions/${submissionId}/confirm`,
    JSON.stringify({ clientSha256 }),
    {
      headers: {
        Authorization: `Bearer ${data.token}`,
        'Content-Type': 'application/json',
      },
    },
  );
  submissionConfirmLatency.add(confirmRes.timings.duration);
  server5xxRate.add(confirmRes.status >= 500);

  check(confirmRes, {
    'submission confirm HTTP 202': (r) => r.status === 202,
    'receipt has sha256': (r) => Boolean(r.json('sha256')),
  });
}
