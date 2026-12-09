import { createClient } from 'npm:@supabase/supabase-js@2';
import { clientIpFrom, emailForLimit, EMAIL_REQUEST_LIMIT, hashForLimit } from './emailRequestLimitRules.ts';
import { getSignedInUser, isServiceRoleRequest } from './internalCallerAuth.ts';

/**
 * Rate limit for public email functions: at most 5 requests per IP or per email address in 15 minutes.
 * Call before any validation or sending. Returns a 429 response to send back, or null when allowed.
 * Only hashes are stored. Other functions (service role) and signed-in admins/owners are not limited.
 */
export async function enforceEmailRequestLimit(
  req: Request,
  corsHeaders: Record<string, string>,
  functionName: string,
  email: unknown,
): Promise<Response | null> {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return null;
  if (isServiceRoleRequest(req)) return null;

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const user = await getSignedInUser(req);
    if (user) {
      const { data: roles } = await admin.from('user_roles').select('role')
        .eq('user_id', user.id).in('role', ['admin', 'owner']).limit(1);
      if (roles && roles.length > 0) return null;
    }

    const key = Deno.env.get('EMAIL_RATE_LIMIT_HASH_KEY') || serviceKey;
    const { data: allowed, error } = await admin.rpc('record_email_request', {
      _function_name: functionName,
      _ip_hash: hashForLimit(clientIpFrom(req.headers), key),
      _email_hash: hashForLimit(emailForLimit(email), key),
      _max_requests: EMAIL_REQUEST_LIMIT.maxRequests,
      _window_minutes: EMAIL_REQUEST_LIMIT.windowMinutes,
    });
    if (error) throw error;
    if (allowed === false) {
      console.info(`[${functionName}] rate limit reached; request refused`);
      return new Response(JSON.stringify({ error: 'Too many requests. Please try again in a few minutes.' }), {
        status: 429,
        headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Retry-After': String(EMAIL_REQUEST_LIMIT.windowMinutes * 60) },
      });
    }
  } catch (err) {
    // A broken limiter must not stop real contact messages or password resets.
    console.error(`[${functionName}] rate limit check failed; allowing request`, (err as Error)?.message);
  }
  return null;
}
