import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { Resend } from "https://esm.sh/resend@4.0.0";
import { SITE_URL, SENDERS, ORGANIZATION_NAME } from "../_shared/domainConstants.ts";
import "../_shared/emailSubjectGuard.ts";
import { bearerToken, emailSubjectProblem, escapeHtml, nojRequestProblem } from "../_shared/emailSendRules.ts";
import { isServiceRoleRequest, refuse } from "../_shared/internalCallerAuth.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

interface NotifyRequest {
  type: 'ticket_purchase' | 'sponsorship_inquiry';
  email: string;
  contact_name?: string;
  // ticket_purchase fields
  tier_summary?: string;
  total_amount?: number;
  is_free?: boolean;
  // sponsorship_inquiry fields
  business_name?: string;
  selected_tier?: string;
  phone?: string;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  // Callers: create-noj-ticket-checkout (service role key) or the Night of Joy sponsor form.
  // Everything below runs before any admin lookup, notification or email.
  if (req.method !== 'POST') return refuse(405, 'Method not allowed', corsHeaders);
  if (!bearerToken(req)) return refuse(401, 'Unauthorized', corsHeaders);

  try {
    let body: NotifyRequest;
    try {
      body = await req.json();
    } catch {
      return refuse(400, 'Request body must be JSON', corsHeaders);
    }
    const problem = nojRequestProblem(body);
    if (problem) {
      console.info(`[notify-admin-noj-activity] refused: ${problem}`);
      return refuse(400, problem, corsHeaders);
    }

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      { auth: { persistSession: false } }
    );

    const { type } = body;
    const email = body.email.trim();
    let contact_name = typeof body.contact_name === 'string' ? body.contact_name.trim() : undefined;
    const fromService = isServiceRoleRequest(req);

    if (!fromService) {
      // The website may only report a sponsor inquiry, and only one that was really
      // just saved by the Night of Joy form. Details come from that saved row, not the request.
      if (type !== 'sponsorship_inquiry') return refuse(401, 'Unauthorized', corsHeaders);
      const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      const { data: submission, error: submissionError } = await supabaseAdmin
        .from("contact_form_submissions")
        .select("id, name, email, subject, message, created_at")
        .eq("source", "night-of-joy")
        .eq("email", email)
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (submissionError) throw submissionError;
      if (!submission) {
        console.info("[notify-admin-noj-activity] refused: no matching recent sponsor inquiry");
        return refuse(400, 'No matching Night of Joy sponsor inquiry found', corsHeaders);
      }
      const message = String(submission.message ?? '');
      contact_name = String(submission.name ?? '').trim() || undefined;
      body.business_name = message.match(/^Business: (.*)$/m)?.[1]?.trim() || undefined;
      body.phone = message.match(/^Phone: (.*)$/m)?.[1]?.trim() || undefined;
      body.selected_tier = String(submission.subject ?? '').replace(/^Night of Joy Sponsorship - /, '').trim() || 'General Inquiry';

      // One alert per saved inquiry: a repeat call sends nothing.
      const displayName = contact_name || email;
      const { data: already } = await supabaseAdmin
        .from("notifications")
        .select("id")
        .eq("title", "💼 Night of Joy Sponsorship Inquiry")
        .like("message", `${displayName.replace(/[%_]/g, '')}%`)
        .gte("created_at", submission.created_at)
        .limit(1);
      if (already && already.length > 0) {
        return new Response(JSON.stringify({ success: true, alreadyNotified: true }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    console.log(`[notify-admin-noj-activity] Processing ${type} notification (service=${fromService})`);

    // Get all admin/owner user IDs
    const { data: adminRoles } = await supabaseAdmin
      .from("user_roles")
      .select("user_id")
      .in("role", ["admin", "owner"]);

    if (!adminRoles || adminRoles.length === 0) {
      console.log("No admins found to notify");
      return new Response(JSON.stringify({ success: true, message: "No admins to notify" }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Build notification content based on type
    let notifTitle = "";
    let notifMessage = "";
    let emailSubject = "";
    let emailBody = "";

    if (type === 'ticket_purchase') {
      const { tier_summary, total_amount, is_free } = body;
      const displayName = contact_name || email;
      const amountText = is_free ? 'Free' : `$${(total_amount || 0).toFixed(2)}`;

      notifTitle = "🎟️ Night of Joy Ticket Purchase";
      notifMessage = `${displayName} purchased tickets (${tier_summary}) — ${amountText}`;
      emailSubject = `🎟️ New Night of Joy Ticket Purchase — ${displayName}`;
      emailBody = `
        <h2>New Ticket Purchase!</h2>
        <p><strong>${escapeHtml(displayName)}</strong> just purchased Night of Joy tickets.</p>
        <table style="border-collapse:collapse;margin:16px 0;">
          <tr><td style="padding:4px 12px 4px 0;font-weight:bold;">Email:</td><td>${escapeHtml(email)}</td></tr>
          ${contact_name ? `<tr><td style="padding:4px 12px 4px 0;font-weight:bold;">Name:</td><td>${escapeHtml(contact_name)}</td></tr>` : ''}
          <tr><td style="padding:4px 12px 4px 0;font-weight:bold;">Tickets:</td><td>${escapeHtml(tier_summary)}</td></tr>
          <tr><td style="padding:4px 12px 4px 0;font-weight:bold;">Amount:</td><td>${amountText}</td></tr>
        </table>
      `;
    } else if (type === 'sponsorship_inquiry') {
      const { business_name, selected_tier, phone } = body;
      const displayName = contact_name || email;

      notifTitle = "💼 Night of Joy Sponsorship Inquiry";
      notifMessage = `${displayName}${business_name ? ` (${business_name})` : ''} submitted a sponsorship inquiry — ${selected_tier || 'General'}`;
      emailSubject = `💼 New Night of Joy Sponsorship Inquiry — ${displayName}`;
      emailBody = `
        <h2>New Sponsorship Inquiry!</h2>
        <p><strong>${escapeHtml(displayName)}</strong> submitted a Night of Joy sponsorship inquiry.</p>
        <table style="border-collapse:collapse;margin:16px 0;">
          <tr><td style="padding:4px 12px 4px 0;font-weight:bold;">Email:</td><td>${escapeHtml(email)}</td></tr>
          ${contact_name ? `<tr><td style="padding:4px 12px 4px 0;font-weight:bold;">Name:</td><td>${escapeHtml(contact_name)}</td></tr>` : ''}
          ${business_name ? `<tr><td style="padding:4px 12px 4px 0;font-weight:bold;">Business:</td><td>${escapeHtml(business_name)}</td></tr>` : ''}
          ${selected_tier ? `<tr><td style="padding:4px 12px 4px 0;font-weight:bold;">Tier:</td><td>${escapeHtml(selected_tier)}</td></tr>` : ''}
          ${phone ? `<tr><td style="padding:4px 12px 4px 0;font-weight:bold;">Phone:</td><td>${escapeHtml(phone)}</td></tr>` : ''}
        </table>
        <p><a href="${SITE_URL}/admin?tab=contact" style="display:inline-block;padding:10px 20px;background:#FF6B35;color:white;text-decoration:none;border-radius:6px;">View in Admin</a></p>
      `;
    }

    // 1. Create in-app notifications for all admins
    const notifications = adminRoles.map(({ user_id }) => ({
      user_id,
      type: 'event' as const,
      title: notifTitle,
      message: notifMessage,
      link: type === 'ticket_purchase' ? '/admin?tab=events' : '/admin?tab=contact',
      metadata: { noj_activity_type: type, email, contact_name },
    }));

    const { error: notifError } = await supabaseAdmin
      .from("notifications")
      .insert(notifications);

    if (notifError) {
      console.error("Failed to create in-app notifications:", notifError);
    } else {
      console.log(`Created ${notifications.length} in-app notifications`);
    }

    // 2. Send email to all admins
    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (resendKey) {
      const resend = new Resend(resendKey);

      // Get admin emails
      const adminIds = adminRoles.map(r => r.user_id);
      const { data: adminProfiles } = await supabaseAdmin
        .from("profiles")
        .select("email")
        .in("id", adminIds);

      const adminEmails = (adminProfiles || [])
        .map(p => p.email)
        .filter(Boolean) as string[];

      if (adminEmails.length > 0) {
        // Get logo
        const { data: logoSetting } = await supabaseAdmin
          .from("app_settings")
          .select("setting_value")
          .eq("setting_key", "logo_url")
          .single();
        const logoUrl = logoSetting?.setting_value || "";

        const html = `
          <!DOCTYPE html>
          <html>
            <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
            <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#333;margin:0;padding:0;">
              <div style="max-width:600px;margin:0 auto;padding:20px;">
                ${logoUrl ? `<div style="text-align:center;padding:20px 0;border-bottom:2px solid #f0f0f0;"><img src="${logoUrl}" alt="Logo" style="max-width:200px;height:auto;border-radius:12px;" /></div>` : ''}
                <div style="padding:30px 0;">
                  ${emailBody}
                </div>
                <div style="text-align:center;padding:20px 0;border-top:2px solid #f0f0f0;color:#666;font-size:14px;">
                  <p>${ORGANIZATION_NAME} — A Night of Joy</p>
                </div>
              </div>
            </body>
          </html>
        `;

        const subjectProblem = emailSubjectProblem(emailSubject);
        if (subjectProblem) {
          console.error(`[notify-admin-noj-activity] email not sent: subject ${subjectProblem}`);
          return refuse(400, 'Email subject is missing', corsHeaders);
        }

        try {
          await resend.emails.send({
            from: SENDERS.notifications,
            to: adminEmails,
            subject: emailSubject,
            html,
          });
          console.log(`Email sent to ${adminEmails.length} admins`);
        } catch (emailErr) {
          console.error("Failed to send admin email:", emailErr);
        }
      }
    } else {
      console.log("RESEND_API_KEY not set, skipping email notification");
    }

    return new Response(
      JSON.stringify({ success: true }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error("[notify-admin-noj-activity] Error:", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    );
  }
});
