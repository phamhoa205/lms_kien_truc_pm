function normalizeApiBase(raw?: string): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
}

const API_BASE = normalizeApiBase(
  (import.meta.env.VITE_API_URL as string | undefined) ??
    (import.meta.env.VITE_API_BASE_URL as string | undefined),
);

function buildApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (!API_BASE) return normalizedPath;
  if (
    API_BASE.endsWith('/api') &&
    (normalizedPath === '/api' || normalizedPath.startsWith('/api/'))
  ) {
    return `${API_BASE}${normalizedPath.slice(4)}`;
  }
  return `${API_BASE}${normalizedPath}`;
}

export interface ApiResult<T> {
  status: number;
  data: T;
  xCache: 'HIT' | 'MISS' | null;
  correlationId: string | null;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly raw?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const DEFAULT_RETRY_DELAYS_MS = [500, 1000, 2000];

function isTransientError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return false;
  }
  if (err instanceof ApiError) {
    return err.status >= 500 || err.status === 0;
  }
  return true; // Network TypeError / XHR onerror
}

export async function withExponentialRetry<T>(
  operation: () => Promise<T>,
  options: {
    maxRetries?: number;
    delaysMs?: number[];
    onRetry?: (attempt: number, maxRetries: number, delayMs: number) => void;
  } = {},
): Promise<T> {
  const delays = options.delaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const maxRetries = options.maxRetries ?? delays.length;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || !isTransientError(err)) {
        throw err;
      }
      const nextAttempt = attempt + 1;
      const delayMs = delays[attempt] ?? delays[delays.length - 1] ?? 2000;
      options.onRetry?.(nextAttempt, maxRetries, delayMs);
      await new Promise((resolve) => window.setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

export async function apiFetch<T = any>(
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {
    ...(options.headers ?? {}),
  };
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(buildApiUrl(path), {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await response.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }

  if (!response.ok) {
    const msg =
      Array.isArray(parsed?.message)
        ? parsed.message.join('; ')
        : typeof parsed?.message === 'string'
          ? parsed.message
          : `Lỗi máy chủ (HTTP ${response.status})`;
    throw new ApiError(response.status, msg, parsed);
  }

  const rawCache = response.headers.get('X-Cache');
  const xCache = rawCache === 'HIT' || rawCache === 'MISS' ? rawCache : null;
  const correlationId = response.headers.get('X-Correlation-Id');

  return { status: response.status, data: parsed as T, xCache, correlationId };
}

/**
 * NFR-07: Fetch with automatic 3x Exponential Backoff retry (500ms, 1000ms, 2000ms)
 * for transient network failures when loading courses & lesson trees.
 */
export async function apiFetchWithRetry<T = any>(
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
    headers?: Record<string, string>;
    onRetry?: (attempt: number, maxRetries: number, delayMs: number) => void;
  } = {},
): Promise<ApiResult<T>> {
  return withExponentialRetry(() => apiFetch<T>(path, options), {
    maxRetries: 3,
    delaysMs: DEFAULT_RETRY_DELAYS_MS,
    onRetry: options.onRetry,
  });
}

/** Compute SHA-256 hex digest directly in browser using Web Crypto API */
export async function computeFileSha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

function putFileOnce(
  presignedUrl: string,
  file: File,
  onProgress: (percent: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Upload cancelled by user', 'AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('PUT', presignedUrl, true);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

    const handleAbort = () => {
      xhr.abort();
      reject(new DOMException('Upload cancelled by user', 'AbortError'));
    };
    signal?.addEventListener('abort', handleAbort, { once: true });

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };

    xhr.onload = () => {
      signal?.removeEventListener('abort', handleAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new ApiError(xhr.status, `Tải tệp lên S3 thất bại (HTTP ${xhr.status}).`));
      }
    };

    xhr.onerror = () => {
      signal?.removeEventListener('abort', handleAbort);
      reject(new Error('Lỗi kết nối mạng khi tải tệp lên S3.'));
    };
    xhr.send(file);
  });
}

/**
 * Direct browser PUT upload to SeaweedFS S3 Presigned URL with progress tracking,
 * AbortSignal cancellation (Cancel/Retry tactic), and NFR-07 Exponential Backoff Retry.
 * IMPORTANT: Never attach Authorization header to S3 Presigned PUT URL!
 */
export function uploadFileToPresignedUrl(
  presignedUrl: string,
  file: File,
  onProgress: (percent: number) => void,
  onRetry?: (attempt: number, maxRetries: number, delayMs: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return withExponentialRetry(() => putFileOnce(presignedUrl, file, onProgress, signal), {
    maxRetries: 3,
    delaysMs: DEFAULT_RETRY_DELAYS_MS,
    onRetry,
  });
}

export interface UpdateAssignmentPayload {
  title?: string;
  description?: string;
  softDeadline?: string;
  hardDeadline?: string;
  gradingMode?: 'RUBRIC' | 'SCALE_10';
  weightPct?: number;
  allowedExtensions?: string[];
  maxFileSizeMb?: number;
}

export async function updateAssignmentApi<T = any>(
  assignmentId: string,
  token: string,
  payload: UpdateAssignmentPayload,
): Promise<ApiResult<T>> {
  return apiFetch<T>(`/api/assignments/${encodeURIComponent(assignmentId)}`, {
    method: 'PATCH',
    token,
    body: payload,
  });
}

export interface LessonAiCitation {
  sourceLabel: string;
  snippet: string;
  score: number;
}

export interface LessonAiAskResponse {
  answer: string;
  citations: LessonAiCitation[];
  provider: string;
  model: string;
  fallbackUsed: boolean;
  indexedChunks: number;
  durationMs: number;
}

export interface LessonAiStatusResponse {
  indexed: boolean;
  chunkCount: number;
  fileType: string;
  aiEnabled: boolean;
  provider: string;
}

export async function askLessonAi(
  courseOfferingId: string,
  moduleId: string,
  question: string,
  token: string,
): Promise<ApiResult<LessonAiAskResponse>> {
  return apiFetch<LessonAiAskResponse>(
    `/api/courses/${encodeURIComponent(courseOfferingId)}/modules/${encodeURIComponent(moduleId)}/ai-ask`,
    {
      method: 'POST',
      token,
      body: { question },
    },
  );
}

export async function getLessonAiStatus(
  courseOfferingId: string,
  moduleId: string,
  token: string,
): Promise<ApiResult<LessonAiStatusResponse>> {
  return apiFetch<LessonAiStatusResponse>(
    `/api/courses/${encodeURIComponent(courseOfferingId)}/modules/${encodeURIComponent(moduleId)}/ai-status`,
    {
      method: 'GET',
      token,
    },
  );
}
