// Import this file for its side effect in every function that sends email:
//   import "../_shared/emailSubjectGuard.ts";
// It stops any request to Resend (SDK or raw fetch, single or batch) whose subject is
// missing, blank, or contains the word "undefined". The send is answered with a 422
// so callers treat it as a failed send; nothing reaches the email provider.
import { emailSubjectProblem } from './emailSendRules.ts';

const RESEND_SEND_URL = /^https:\/\/api\.resend\.com\/emails(\/batch)?\/?(\?.*)?$/;
const state = globalThis as unknown as { __emailSubjectGuardInstalled?: boolean };

if (!state.__emailSubjectGuardInstalled) {
  state.__emailSubjectGuardInstalled = true;
  const originalFetch = globalThis.fetch.bind(globalThis);

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (method !== 'POST' || !RESEND_SEND_URL.test(url)) return originalFetch(input, init);

    let problem: string | null = 'unreadable-body';
    try {
      const raw = init?.body ?? (input instanceof Request ? await input.clone().text() : undefined);
      if (typeof raw === 'string') {
        const payload = JSON.parse(raw);
        const emails = Array.isArray(payload) ? payload : [payload];
        problem = emails.length === 0 ? 'missing' : null;
        for (const email of emails) {
          problem = emailSubjectProblem(email?.subject);
          if (problem) break;
        }
      }
    } catch {
      problem = 'unreadable-body';
    }
    if (!problem) return originalFetch(input, init);

    // Never log the subject or body.
    console.error(`[email-subject-guard] blocked send reason=${problem}`);
    return new Response(JSON.stringify({
      statusCode: 422,
      name: 'validation_error',
      message: `Email not sent: subject ${problem}`,
    }), { status: 422, headers: { 'Content-Type': 'application/json' } });
  };
}
