import { createHash, timingSafeEqual } from 'node:crypto';

// Pure rules shared by email-sending functions (no Deno/network use, so unit tests can import them).

export type SubjectProblem = 'missing' | 'empty' | 'contains-undefined';

/** A subject must be real text and must never contain the word "undefined". */
export function emailSubjectProblem(subject: unknown): SubjectProblem | null {
  if (typeof subject !== 'string') return 'missing';
  if (subject.trim().length === 0) return 'empty';
  if (/\bundefined\b/i.test(subject)) return 'contains-undefined';
  return null;
}

export function bearerToken(request: Request): string | null {
  return request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1] ?? null;
}

/** Exact, constant-time match against the configured service role key. Fails closed when unset. */
export function isServiceRoleToken(token: string | null, serviceKey: string | undefined): boolean {
  if (!token || !serviceKey) return false;
  return timingSafeEqual(
    createHash('sha256').update(token).digest(),
    createHash('sha256').update(serviceKey).digest(),
  );
}

export const NOJ_ACTIVITY_TYPES = ['ticket_purchase', 'sponsorship_inquiry'] as const;
export type NojActivityType = typeof NOJ_ACTIVITY_TYPES[number];

/** Returns why a Night of Joy admin-alert request must be refused, or null when it is usable. */
export function nojRequestProblem(body: unknown): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Request body must be a JSON object';
  const { type, email } = body as Record<string, unknown>;
  if (typeof type !== 'string' || !(NOJ_ACTIVITY_TYPES as readonly string[]).includes(type)) {
    return 'type must be ticket_purchase or sponsorship_inquiry';
  }
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || email.length > 255) {
    return 'A valid email is required';
  }
  return null;
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
