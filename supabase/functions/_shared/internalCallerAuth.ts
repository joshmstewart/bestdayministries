import { createClient } from 'npm:@supabase/supabase-js@2';
import { bearerToken, isServiceRoleToken } from './emailSendRules.ts';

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
