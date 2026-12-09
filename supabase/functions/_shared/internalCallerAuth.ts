import { createClient } from 'npm:@supabase/supabase-js@2';
import { bearerToken, isServiceRoleToken } from './emailSendRules.ts';
import { authenticateCronRequest } from './cron-auth.ts';

const json = (status: number, error: string, corsHeaders: Record<string, string>) =>
  new Response(JSON.stringify({ error }), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

export function isServiceRoleRequest(req: Request): boolean {
  return isServiceRoleToken(bearerToken(req), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));
}

/**
 * For functions only cron jobs or other functions may run (email queue processors).
 * Returns a 401 response to send back, or null when the caller holds the service role key.
 */
export function requireServiceRole(req: Request, corsHeaders: Record<string, string>, name: string): Response | null {
  if (isServiceRoleRequest(req)) return null;
  console.info(`[${name}] denied: caller is not the service role`);
  return json(401, 'Unauthorized', corsHeaders);
}

/** Verified signed-in user (id + email from the token), or null. */
export async function getSignedInUser(req: Request): Promise<{ id: string; email: string | null } | null> {
  const token = bearerToken(req);
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!token || !url || !anonKey) return null;
  try {
    const auth = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await auth.auth.getClaims(token);
    const id = data?.claims?.sub;
    if (error || typeof id !== 'string' || data?.claims?.role !== 'authenticated') return null;
    const email = typeof data.claims.email === 'string' ? data.claims.email : null;
    return { id, email };
  } catch {
    return null;
  }
}

export const refuse = json;

/**
 * For functions only other functions or the admin screens may run.
 * Returns null for the service role key or a signed-in admin/owner;
 * otherwise a 401 (no valid sign-in) or 403 (signed in, not admin/owner) response.
 */
export async function requireServiceRoleOrAdmin(req: Request, corsHeaders: Record<string, string>, name: string): Promise<Response | null> {
  if (isServiceRoleRequest(req)) return null;
  const user = await getSignedInUser(req);
  if (!user) {
    console.info(`[${name}] denied: no valid sign-in`);
    return json(401, 'Unauthorized', corsHeaders);
  }
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: roles, error } = await admin.from('user_roles').select('role')
      .eq('user_id', user.id).in('role', ['admin', 'owner']).limit(1);
    if (!error && roles && roles.length > 0) return null;
  } catch {
    // fall through to refusal
  }
  console.info(`[${name}] denied: signed-in caller is not admin/owner`);
  return json(403, 'Admin or owner access required', corsHeaders);
}

/** True when the request carries the platform-managed schedule secret. */
export function isManagedCronRequest(req: Request): boolean {
  if (!Deno.env.get('LOVABLE_CRON_SECRET')) return false;
  return authenticateCronRequest(req) === null;
}

/**
 * For scheduled queue processors that admin screens may also run.
 * Accepts the managed schedule secret, the service role key, or a signed-in admin/owner.
 */
export async function requireCronServiceRoleOrAdmin(
  req: Request,
  corsHeaders: Record<string, string>,
  name: string,
): Promise<Response | null> {
  if (isManagedCronRequest(req)) {
    console.info(`[${name}] caller: managed schedule`);
    return null;
  }
  return requireServiceRoleOrAdmin(req, corsHeaders, name);
}
