import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const server5xxRate = new Rate('server_5xx_rate');
const courseReadLatency = new Trend('course_cache_read_ms');
const quizAutosaveLatency = new Trend('quiz_autosave_ms');

const BASE_URL = __ENV.API_BASE_URL || 'http://localhost:3000';

export const options = {
  scenarios: {
    course_read_spike: {
      executor: 'ramping-vus',
      startVUs: 5,
      stages: [
        { duration: '15s', target: 30 },
        { duration: '30s', target: 50 },
        { duration: '15s', target: 0 },
      ],
      exec: 'courseReadScenario',
    },
    exam_autosave_spike: {
      executor: 'ramping-vus',
      startVUs: 5,
      stages: [
        { duration: '15s', target: 25 },
        { duration: '30s', target: 40 },
        { duration: '15s', target: 0 },
      ],
      exec: 'examAutosaveScenario',
    },
  },
  thresholds: {
    course_cache_read_ms: ['p(95)<1000'], // QAS-1: P95 < 1.0s
    quiz_autosave_ms: ['p(95)<1000'],     // QAS-3: Redis Write-Behind fast autosave
    server_5xx_rate: ['rate==0'],         // 0% HTTP 5xx errors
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
