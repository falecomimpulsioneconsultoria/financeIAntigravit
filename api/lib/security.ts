import crypto from 'node:crypto';

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const rateLimitStore = new Map<string, RateLimitEntry>();
const MAX_STORE_ENTRIES = 500;

function cleanupRateLimitStore(now: number): void {
  if (rateLimitStore.size <= MAX_STORE_ENTRIES) return;
  for (const [k, entry] of rateLimitStore.entries()) {
    if (entry.resetAt <= now) {
      rateLimitStore.delete(k);
    }
  }
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return 'unknown';
}

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  cleanupRateLimitStore(now);

  const existing = rateLimitStore.get(key);
  if (!existing || existing.resetAt <= now) {
    rateLimitStore.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= maxRequests) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function getAllowedOrigins(request: Request): Set<string> {
  const allowed = new Set<string>();

  const rawList = process.env.ALLOWED_ORIGINS || '';
  for (const item of rawList.split(',')) {
    const trimmed = item.trim().replace(/\/+$/, '');
    if (trimmed) allowed.add(trimmed);
  }

  for (const envUrl of [process.env.APP_URL, process.env.VITE_APP_URL]) {
    const trimmed = envUrl?.trim().replace(/\/+$/, '');
    if (trimmed) allowed.add(trimmed);
  }

  if (process.env.VERCEL_URL?.trim()) {
    allowed.add(`https://${process.env.VERCEL_URL.trim()}`);
  }

  try {
    const reqOrigin = new URL(request.url).origin;
    if (reqOrigin && reqOrigin !== 'null') {
      allowed.add(reqOrigin);
    }
  } catch {
    // ignore malformed URL
  }

  if (process.env.VERCEL_ENV !== 'production') {
    allowed.add('http://localhost:3000');
    allowed.add('http://localhost:5173');
    allowed.add('http://127.0.0.1:3000');
    allowed.add('http://127.0.0.1:5173');
  }

  return allowed;
}

export function buildCorsHeaders(
  request: Request,
  methods: string,
  allowHeaders: string,
  exposeHeaders?: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': allowHeaders,
  };

  if (exposeHeaders) {
    headers['Access-Control-Expose-Headers'] = exposeHeaders;
  }

  const origin = request.headers.get('origin')?.trim();
  if (origin) {
    const allowed = getAllowedOrigins(request);
    if (allowed.has(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Vary'] = 'Origin';
    }
  }

  return headers;
}
