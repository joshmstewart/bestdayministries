import { createHmac } from 'node:crypto';

// Pure rules for the public email rate limit (no Deno/network use, so unit tests can import them).

export const EMAIL_REQUEST_LIMIT = { maxRequests: 5, windowMinutes: 15 } as const;

/** Caller IP as the platform reports it; null when no header carries one. */
export function clientIpFrom(headers: Headers): string | null {
  const direct = headers.get('cf-connecting-ip') ?? headers.get('x-real-ip');
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0];
  const ip = (direct ?? forwarded ?? '').trim();
  return ip.length > 0 && ip.length <= 64 ? ip : null;
}

/** Lower-cased, trimmed address, or null when the value is not usable as an email. */
export function emailForLimit(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length > 0 && email.length <= 255 && email.includes('@') ? email : null;
}

/** Keyed one-way hash, so the stored value cannot be turned back into the IP or address. */
export function hashForLimit(value: string | null, key: string): string | null {
  if (!value || !key) return null;
  return createHmac('sha256', key).update(value).digest('hex');
}
