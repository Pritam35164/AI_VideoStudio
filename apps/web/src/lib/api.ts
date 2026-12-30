import { publicConfig } from './env';

export type AppRole = 'user' | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: AppRole;
}

export type JobStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'refunded'
  | 'enqueue_failed'
  | 'abandoned_refunded';

export interface VideoJob {
  id: string;
  userId: string;
  productId: string | null;
  status: JobStatus;
  reservedCredits: number;
  attempts: number;
  maxAttempts: number;
  adBrief: string;
  failureReason: string | null;
  queuedAt: string;
  processingStartedAt: string | null;
  completedAt: string | null;
  failedAt: string | null;
  refundedAt: string | null;
  createdAt: string;
  updatedAt: string;
  signedDownloadUrl: string | null;
  signedUrlExpiresInSeconds: number | null;
}

export interface ProductItem {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  thumbnail_name: string | null;
  thumbnail_bytes: number | null;
  thumbnail_mime: string | null;
  ad_brief: string | null;
  created_at: string;
}

export interface CreditLedgerEntry {
  id: string;
  job_id: string | null;
  entry_type: 'grant' | 'reserve' | 'finalize' | 'refund';
  delta: number;
  balance_after: number;
  reserved_after: number;
  reason: string;
  request_id: string | null;
  created_at: string;
}

export interface CreditSummaryResponse {
  available: number;
  reserved: number;
  costPerGeneration: number;
  updatedAt: string;
  ledger: CreditLedgerEntry[];
  requestId: string;
}

export interface CatalogItem {
  id: string;
  slug: string;
  title: string;
  category: string;
  summary: string;
  duration_sec: number;
  accent: string;
}

export interface RateLimitMeta {
  limit: number | null;
  remaining: number | null;
  resetSeconds: number | null;
  retryAfterSeconds: number | null;
  requestId: string | null;
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly requestId: string | null;
  public readonly rateLimit: RateLimitMeta;

  constructor(
    message: string,
    status: number,
    code: string,
    requestId: string | null,
    rateLimit: RateLimitMeta
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.rateLimit = rateLimit;
  }
}

const TOKEN_STORAGE_KEY = 'edxso_studio_session_v1';

export function getStoredSession(): { token: string; user: AuthUser } | null {
  try {
    const raw = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.token === 'string' && parsed.user) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveStoredSession(token: string, user: AuthUser): void {
  window.sessionStorage.setItem(
    TOKEN_STORAGE_KEY,
    JSON.stringify({ token, user })
  );
}

export function clearStoredSession(): void {
  window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
}

function parseRateLimitHeaders(headers: Headers): RateLimitMeta {
  const num = (name: string) => {
    const raw = headers.get(name);
    if (raw === null) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : null;
  };
  return {
    limit: num('x-ratelimit-limit'),
    remaining: num('x-ratelimit-remaining'),
    resetSeconds: num('x-ratelimit-reset'),
    retryAfterSeconds: num('retry-after'),
    requestId: headers.get('x-request-id'),
  };
}

async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<{ data: T; meta: RateLimitMeta; status: number }> {
  const session = getStoredSession();
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (session?.token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${session.token}`);
  }

  const response = await fetch(`${publicConfig.apiBaseUrl}${path}`, {
    ...options,
    headers,
  });

  const meta = parseRateLimitHeaders(response.headers);
  const text = await response.text();
  let body: Record<string, unknown> = {};
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { message: text };
    }
  }

  if (!response.ok) {
    const message =
      (typeof body.message === 'string' && body.message) ||
      `Request failed with HTTP ${response.status}`;
    const code =
      (typeof body.error === 'string' && body.error) || 'api_request_failed';
    const reqId =
      (typeof body.requestId === 'string' && body.requestId) || meta.requestId;
    throw new ApiClientError(message, response.status, code, reqId, meta);
  }

  return {
    data: body as T,
    meta,
    status: response.status,
  };
}

export const studioApi = {
  async login(email: string, password: string) {
    return apiRequest<{
      accessToken: string;
      user: AuthUser;
      requestId: string;
    }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  async signup(email: string, password: string, displayName?: string) {
    return apiRequest<{
      accessToken: string;
      user: AuthUser;
      requestId: string;
    }>('/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, displayName }),
    });
  },

  async me() {
    return apiRequest<{ user: AuthUser; requestId: string }>('/auth/me');
  },

  async getCreditsBalance() {
    return apiRequest<CreditSummaryResponse>('/credits/balance');
  },

  async listProducts() {
    return apiRequest<{ products: ProductItem[]; requestId: string }>(
      '/products'
    );
  },

  async generateVideo(
    idempotencyKey: string,
    payload: {
      productId?: string | null;
      productName?: string;
      productDescription?: string;
      thumbnailName?: string;
      thumbnailBytes?: number;
      thumbnailMime?: 'image/jpeg' | 'image/png' | 'image/webp';
      adBrief: string;
      aspectRatio?: '16:9' | '9:16' | '1:1';
      targetDurationSec?: number;
    }
  ) {
    return apiRequest<{
      jobId: string;
      status: JobStatus;
      reservedCredits: number;
      availableBalance: number;
      reservedBalance: number;
      idempotentReplay: boolean;
      requestId: string;
    }>('/generate', {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(payload),
    });
  },

  async listJobs(includeAllForAdmin = false) {
    const qs = includeAllForAdmin ? '?all=true' : '';
    return apiRequest<{ jobs: VideoJob[]; requestId: string }>(`/jobs${qs}`);
  },

  async getJob(jobId: string) {
    return apiRequest<{ job: VideoJob; requestId: string }>(
      `/jobs/${encodeURIComponent(jobId)}`
    );
  },

  async retryJob(jobId: string) {
    return apiRequest<{
      jobId: string;
      previousJobId: string;
      status: JobStatus;
      reservedCredits: number;
      availableBalance: number;
      reservedBalance: number;
      idempotentReplay: boolean;
      requestId: string;
    }>(`/jobs/${encodeURIComponent(jobId)}/retry`, {
      method: 'POST',
    });
  },

  async fetchSignedArtifact(signedRelativeOrAbsoluteUrl: string) {
    const res = await fetch(signedRelativeOrAbsoluteUrl);
    const meta = parseRateLimitHeaders(res.headers);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new ApiClientError(
        body.message || `Signed URL verification failed (${res.status})`,
        res.status,
        body.error || 'signed_url_invalid',
        body.requestId || meta.requestId,
        meta
      );
    }
    return body;
  },

  async getCatalog(params: { page?: number; pageSize?: number; category?: string }) {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    if (params.category) search.set('category', params.category);
    const qs = search.toString() ? `?${search.toString()}` : '';
    return apiRequest<{
      items: CatalogItem[];
      pagination: {
        page: number;
        pageSize: number;
        total: number;
        totalPages: number;
      };
      telemetry: {
        clientKind: string;
        rateLimitMaxPerMinute: number;
      };
      requestId: string;
    }>(`/demo/catalog${qs}`);
  },

  async getAdminOverview() {
    return apiRequest<{
      queue: {
        waiting: number;
        active: number;
        failed: number;
        completed: number;
        dlq: number;
        workerLastHeartbeatEpochSec: number;
      };
      workerHeartbeatAgeSeconds: number | null;
      jobsByStatus: Record<string, number>;
      staleJobCount: number;
      recentAuditLogs: Array<{
        id: string;
        actor_user_id: string;
        actor_role: string;
        action: string;
        request_id: string | null;
        metadata: Record<string, unknown>;
        created_at: string;
      }>;
      requestId: string;
    }>('/admin/overview');
  },

  async triggerAdminReconcile(ttlMinutes?: number) {
    return apiRequest<{
      reconciliation: {
        refunded_count: number;
        ttl_minutes: number;
        cutoff: string;
        refunded_job_ids?: string[];
      };
      requestId: string;
    }>('/admin/reconcile', {
      method: 'POST',
      body: JSON.stringify(ttlMinutes ? { ttlMinutes } : {}),
    });
  },
};
