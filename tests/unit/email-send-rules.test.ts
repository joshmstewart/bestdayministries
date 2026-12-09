// Additive security regressions for the Dec 8 2026 unrequested-email incident.
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { emailSubjectProblem, isServiceRoleToken, nojRequestProblem } from '../../supabase/functions/_shared/emailSendRules';

describe('email subject rule', () => {
  it('refuses a missing subject', () => expect(emailSubjectProblem(undefined)).toBe('missing'));
  it('refuses an empty or blank subject', () => {
    expect(emailSubjectProblem('')).toBe('empty');
    expect(emailSubjectProblem('   ')).toBe('empty');
  });
  it('refuses a subject containing the word "undefined"', () => {
    expect(emailSubjectProblem('🏪 New Vendor Application: undefined')).toBe('contains-undefined');
  });
  it('allows a normal subject', () => expect(emailSubjectProblem('New Vendor Application: Joy Crafts')).toBeNull());
});

describe('queue processors accept only the service role key', () => {
  it('accepts exactly the configured key', () => expect(isServiceRoleToken('server-key', 'server-key')).toBe(true));
  it('refuses the publishable key or any other token', () => expect(isServiceRoleToken('publishable-key', 'server-key')).toBe(false));
  it('refuses a missing token', () => expect(isServiceRoleToken(null, 'server-key')).toBe(false));
  it('refuses everything when the key is not configured', () => expect(isServiceRoleToken('server-key', undefined)).toBe(false));
});

describe('Night of Joy admin alert request', () => {
  it('refuses an empty request', () => expect(nojRequestProblem({})).not.toBeNull());
  it('refuses an unknown type', () => expect(nojRequestProblem({ type: 'other', email: 'a@b.co' })).not.toBeNull());
  it('refuses a request with no email', () => expect(nojRequestProblem({ type: 'ticket_purchase' })).not.toBeNull());
  it('allows ticket_purchase and sponsorship_inquiry with an email', () => {
    expect(nojRequestProblem({ type: 'ticket_purchase', email: 'a@b.co' })).toBeNull();
    expect(nojRequestProblem({ type: 'sponsorship_inquiry', email: 'a@b.co' })).toBeNull();
  });
});

describe('shared send guard', () => {
  const provider = vi.fn(async () => new Response('{"id":"x"}', { status: 200 }));
  const send = (body: unknown, url = 'https://api.resend.com/emails') =>
    fetch(url, { method: 'POST', body: JSON.stringify(body) });
  beforeAll(async () => {
    vi.stubGlobal('fetch', provider);
    await import('../../supabase/functions/_shared/emailSubjectGuard');
  });
  it('never reaches the email provider with an empty subject', async () => {
    provider.mockClear();
    expect((await send({ to: 'a@b.co', subject: '' })).status).toBe(422);
    expect((await send({ to: 'a@b.co' })).status).toBe(422);
    expect(provider).not.toHaveBeenCalled();
  });
  it('never reaches the email provider with "undefined" in the subject', async () => {
    provider.mockClear();
    expect((await send({ to: 'a@b.co', subject: 'New Vendor Application: undefined' })).status).toBe(422);
    expect((await send([{ subject: 'Fine' }, { subject: 'undefined' }], 'https://api.resend.com/emails/batch')).status).toBe(422);
    expect(provider).not.toHaveBeenCalled();
  });
  it('lets a normal email through', async () => {
    provider.mockClear();
    expect((await send({ to: 'a@b.co', subject: 'Hello' })).status).toBe(200);
    expect(provider).toHaveBeenCalledTimes(1);
  });
});

// 2026-12-09 lock-down: every function that sends email carries the subject check,
// and the internal-only senders refuse outside callers before doing any work.
describe('email function lock-down wiring', () => {
  const fs = require('node:fs') as typeof import('node:fs');
  const read = (name: string) => fs.readFileSync(`supabase/functions/${name}/index.ts`, 'utf8');
  const all = fs.readdirSync('supabase/functions').filter(n => fs.existsSync(`supabase/functions/${n}/index.ts`));

  it('adds the subject check to every function that talks to the email provider', () => {
    const senders = all.filter(n => /resend/i.test(read(n)) && /emails\.send|api\.resend\.com\/emails|batch\.send/.test(read(n)));
    expect(senders.length).toBeGreaterThanOrEqual(38);
    expect(senders.filter(n => !read(n).includes('_shared/emailSubjectGuard.ts'))).toEqual([]);
  });

  it('locks internal-only senders to the service role key', () => {
    const internal = ['prayer-expiry-notifications', 'notify-admins-new-message', 'notify-rider-new-supporter',
      'send-approval-notification', 'send-message-notification', 'send-bike-pledge-email', 'send-noj-confirmation-email',
      'send-order-confirmation', 'send-vendor-order-notification'];
    expect(internal.filter(n => !/const denied = requireServiceRole\(req, corsHeaders/.test(read(n)))).toEqual([]);
  });

  it('locks admin screens\' senders to the service role key or an admin/owner', () => {
    const adminOrInternal = ['send-notification-email', 'send-order-shipped', 'notify-admin-assignment', 'run-health-check'];
    expect(adminOrInternal.filter(n => !/const denied = await requireServiceRoleOrAdmin\(req, corsHeaders/.test(read(n)))).toEqual([]);
    const scheduled = ['process-event-email-queue', 'process-event-update-email-queue'];
    expect(scheduled.filter(n => !/const denied = await requireCronServiceRoleOrAdmin\(req, corsHeaders, '[a-z-]+'\);/.test(read(n)))).toEqual([]);
  });

  it('runs the all-donor donation sync only for the managed schedule or the service role key', () => {
    const src = read('sync-donation-history');
    expect(src).not.toMatch(/x-schedule|x-cron-secret|substring\(0, 32\)/i);
    expect(src).toMatch(/if \(managed \|\| isServiceRoleRequest\(req\)\) \{\s+isCronJob = true;/);
    // a signed-in caller (admins included) only ever gets their own email
    expect(src).toMatch(/targetEmail = userData\.user\.email;/);
    expect(src.match(/isCronJob = true/g)).toHaveLength(1);
  });

  it('no longer lets the vendor order email be redirected to another address', () => {
    expect(read('send-vendor-order-notification')).not.toMatch(/recipientOverride/);
    expect(read('e2e-marketplace-smoke-test')).not.toMatch(/recipientOverride/);
  });

  it('never calls an internal-only sender with the publishable key', () => {
    const src = read('process-inbound-email');
    expect(src).toMatch(/notify-admins-new-message/);
    expect(src).not.toMatch(/SUPABASE_ANON_KEY/);
  });
});

// 2026-12-09: rate limit for the public contact email and password reset functions.
describe('public email rate limit rules', () => {
  const rules = () => import('../../supabase/functions/_shared/emailRequestLimitRules');
  const fs = require('node:fs') as typeof import('node:fs');

  it('allows 5 requests per IP or email address in 15 minutes', async () => {
    expect((await rules()).EMAIL_REQUEST_LIMIT).toEqual({ maxRequests: 5, windowMinutes: 15 });
  });
  it('stores a keyed hash, never the raw IP or address', async () => {
    const { hashForLimit } = await rules();
    const hash = hashForLimit('person@example.org', 'key-one')!;
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain('person');
    expect(hashForLimit('person@example.org', 'key-one')).toBe(hash);
    expect(hashForLimit('person@example.org', 'key-two')).not.toBe(hash);
    expect(hashForLimit(null, 'key-one')).toBeNull();
  });
  it('treats differently typed copies of one address as the same address', async () => {
    const { emailForLimit } = await rules();
    expect(emailForLimit('  Person@Example.ORG ')).toBe('person@example.org');
    expect(emailForLimit(42)).toBeNull();
    expect(emailForLimit('not-an-address')).toBeNull();
  });
  it('reads the caller IP the platform reports', async () => {
    const { clientIpFrom } = await rules();
    expect(clientIpFrom(new Headers({ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '198.51.100.1' }))).toBe('203.0.113.9');
    expect(clientIpFrom(new Headers({ 'x-forwarded-for': '198.51.100.1, 10.0.0.1' }))).toBe('198.51.100.1');
    expect(clientIpFrom(new Headers())).toBeNull();
  });
  it('checks the limit before either function validates or sends', () => {
    for (const name of ['send-contact-email', 'send-password-reset']) {
      const src = fs.readFileSync(`supabase/functions/${name}/index.ts`, 'utf8');
      const limit = src.indexOf('await enforceEmailRequestLimit(');
      expect(limit).toBeGreaterThan(-1);
      expect(limit).toBeLessThan(src.indexOf('resend.emails.send'));
    }
  });
});
