import { performance } from 'node:perf_hooks';

const BASE_URL = (
  process.env.LOAD_BASE_URL ??
  process.env.API_BASE_URL ??
  'http://127.0.0.1:3000'
).replace(/\/$/, '');
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY ?? 15);
const TOTAL_REQUESTS_PER_SCENARIO = Number(process.env.LOAD_REQUESTS ?? 45);

interface ScenarioMetrics {
  name: string;
  total: number;
  ok2xx: number;
  rateLimited429: number;
  errors5xx: number;
  cacheHits: number;
  latenciesMs: number[];
  durationSec: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

async function runConcurrentPool(
  name: string,
  total: number,
  concurrency: number,
  worker: (index: number) => Promise<{ status: number; xCache?: string | null; ms: number }>,
): Promise<ScenarioMetrics> {
  const latenciesMs: number[] = [];
  let ok2xx = 0;
  let rateLimited429 = 0;
  let errors5xx = 0;
  let cacheHits = 0;
  let cursor = 0;

  const tStart = performance.now();

  const runners = Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= total) break;

      try {
        const res = await worker(idx);
        latenciesMs.push(res.ms);
        if (res.status >= 200 && res.status < 300) ok2xx += 1;
        else if (res.status === 429) rateLimited429 += 1;
        else if (res.status >= 500) errors5xx += 1;
        if (res.xCache === 'HIT') cacheHits += 1;
      } catch {
        errors5xx += 1;
      }
    }
  });

  await Promise.all(runners);
  const durationSec = Math.max(0.001, (performance.now() - tStart) / 1000);
  latenciesMs.sort((a, b) => a - b);

  return {
    name,
    total,
    ok2xx,
    rateLimited429,
    errors5xx,
    cacheHits,
    latenciesMs,
    durationSec,
  };
}

async function main(): Promise<void> {
  console.log(`\n🚀 UniLMS Node.js Load Test -> ${BASE_URL}`);
  console.log(`   Concurrency: ${CONCURRENCY} | Requests/Scenario: ${TOTAL_REQUESTS_PER_SCENARIO}\n`);

  // Authenticate Student
  const loginRes = await fetch(`${BASE_URL}/api/v1/iam/auth/sso-mock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'sv01@ictu.edu.vn' }),
  });
  if (!loginRes.ok) {
    throw new Error(`Cannot authenticate against ${BASE_URL} (HTTP ${loginRes.status}). Is API running?`);
  }
  const { accessToken } = (await loginRes.json()) as { accessToken: string };

  // Start a Quiz attempt for Write-Behind Autosave load test
  const startRes = await fetch(
    `${BASE_URL}/api/quizzes/66666666-6666-4666-8666-666666666601/start`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  const { attemptId } = (await startRes.json()) as { attemptId: string };

  // Scenario 1: Course Tree Read Spike (Redis Cache-Aside)
  const courseMetrics = await runConcurrentPool(
    'Course Tree Read (Cache-Aside)',
    TOTAL_REQUESTS_PER_SCENARIO,
    CONCURRENCY,
    async () => {
      const t0 = performance.now();
      const res = await fetch(`${BASE_URL}/api/courses/SE301-HK1-2026/tree`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      await res.text();
      return {
        status: res.status,
        xCache: res.headers.get('x-cache'),
        ms: performance.now() - t0,
      };
    },
  );

  // Scenario 2: Quiz Autosave Spike (Redis Write-Behind)
  const quizMetrics = await runConcurrentPool(
    'Quiz Autosave (Redis Write-Behind)',
    TOTAL_REQUESTS_PER_SCENARIO,
    CONCURRENCY,
    async (i) => {
      const t0 = performance.now();
      const res = await fetch(`${BASE_URL}/api/quizzes/${attemptId}/autosave`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          answers: { 'qb-se301-1': i % 2 === 0 ? 'B' : 'A', 'qb-se301-2': 'A' },
        }),
      });
      await res.text();
      return { status: res.status, ms: performance.now() - t0 };
    },
  );

  const summary = [courseMetrics, quizMetrics].map((m) => ({
    Scenario: m.name,
    Reqs: m.total,
    '2xx': m.ok2xx,
    '5xx (%)': `${((m.errors5xx / m.total) * 100).toFixed(2)}%`,
    'Cache HIT': m.cacheHits > 0 ? `${Math.round((m.cacheHits / m.total) * 100)}%` : 'N/A',
    'P50 (ms)': percentile(m.latenciesMs, 50),
    'P95 (ms)': percentile(m.latenciesMs, 95),
    'TPS (req/s)': Number((m.total / m.durationSec).toFixed(1)),
  }));

  console.table(summary);

  const p95Course = percentile(courseMetrics.latenciesMs, 95);
  const total5xx = courseMetrics.errors5xx + quizMetrics.errors5xx;
  if (p95Course >= 1000 || total5xx > 0) {
    console.error(`❌ Threshold failed: Course P95=${p95Course}ms (<1000ms), 5xx=${total5xx}`);
    process.exit(1);
  }
  console.log('✅ Load Test PASSED: Course P95 < 1000ms and 0.00% HTTP 5xx errors!');
}

main().catch((err) => {
  console.error('❌ Load test failed:', err);
  process.exit(1);
});
