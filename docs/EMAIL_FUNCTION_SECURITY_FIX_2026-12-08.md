# Email function lock-down — 2026-12-08 incident

## What happened
On Dec 8 2026 (about 4:16 PM and 6:39 PM Mountain) an outside caller hit email functions one after
another with empty requests, using only the public function names and publishable key. Five functions
sent email as a result. No site code was involved.

## Fixed and deployed (2026-12-09 02:18 UTC)

| Function | Who can call it now | Refusals |
|---|---|---|
| process-badge-earned-email-queue | Service role key only | anything else → 401 before the queue is read |
| process-content-like-email-queue | Service role key only | same |
| process-sponsorship-email-queue | Service role key only | same |
| notify-admin-noj-activity | `ticket_purchase`: service role key only (create-noj-ticket-checkout). `sponsorship_inquiry`: service role key, or the website **only when** a Night of Joy inquiry with that email was saved in `contact_form_submissions` in the last 10 minutes; details then come from that saved row and a repeat call sends nothing | no bearer → 401; bad/missing `type` or email → 400; website `ticket_purchase` → 401; no matching inquiry → 400 |
| send-vendor-application-email | Signed-in user only, for their own **pending** `vendors` row. Business name, description, categories come from the database; applicant email from the verified sign-in. One announcement per application (checked in `email_audit_log`) | not signed in → 401; missing/unknown/not-owned `vendorId`, not pending, no business name → 400 |

Note: the sponsor form is open to visitors who are not signed in (the table allows anonymous inserts),
so "signed-in only" would have silenced admin alerts for guests. The saved-inquiry check replaces it.

### How the three queues run today
No cron job, database trigger, function or page calls any of the three. Rows are added by database
triggers, but nothing processes them on a schedule. Before Dec 8 they were only ever emptied when
something called the function directly. All three queues currently have 0 unsent rows
(4 / 10 / 10 rows total, untouched). **No schedule was added.** Until one is, badge, like and
sponsorship emails will queue and not send. A future cron job must send the service role key.

## Shared checks
- `_shared/emailSendRules.ts` — pure rules: subject rule, service-key match (constant time), NOJ request rule.
- `_shared/internalCallerAuth.ts` — `requireServiceRole`, `getSignedInUser`.
- `_shared/emailSubjectGuard.ts` — imported for its side effect. Stops any request to Resend (SDK or raw
  fetch, single or batch) whose subject is missing, blank, or contains the word "undefined"; the caller
  sees a failed send (422). **Imported by the five functions above only.** The other 33 need one import
  line each (`import "../_shared/emailSubjectGuard.ts";`) and a redeploy — waiting for owner OK.
- Tests: `tests/unit/email-send-rules.test.ts` (15).

## Evidence (refused requests only; no email sent)
- GET with no key → 405 on notify-admin-noj-activity and send-vendor-application-email (proved the new code was live before any POST).
- Queues ×3: no key → 401; publishable key → 401; OPTIONS → 200.
- notify-admin-noj-activity: no key → 401; empty → 400; bad type → 400; no email → 400; website ticket_purchase → 401; inquiry never submitted → 400.
- send-vendor-application-email: no key → 401; publishable key → 401.
- After the probes: 0 new `email_audit_log` rows, 0 new Night of Joy notifications, queue row counts unchanged.
- Not exercised (would send real email): a real ticket checkout, a real sponsor inquiry, a real vendor sign-up, and a signed-in refusal on the vendor function (no test sign-in available).

## Every other function that sends email (not changed)

"Open" = anyone with the public function name and publishable key (or no key) can call it.

| Function | Who can call it now | Missing-detail risk | Suggested change |
|---|---|---|---|
| process-event-email-queue | Open. Cron every 5 min + Event admin page | Sends whatever is queued | Service role or admin only |
| process-event-update-email-queue | Open. Cron every 5 min + Event admin page | Same | Service role or admin only |
| prayer-expiry-notifications | Open. No caller found | Emails every user with an expiring prayer; repeatable | Service role only |
| notify-admin-assignment | Open. Called by Contact Submissions (admin) | Caller supplies sender name and subject | Admin/owner only; read details from DB |
| notify-admin-new-contact | Open. Called by public contact form | Looks up submission by id; repeatable for any id | Require a just-saved submission, once per submission |
| notify-admins-new-message | Open. No caller found | Caller supplies sender name → "from undefined" possible | Service role only, or remove |
| notify-rider-new-supporter | Open. No caller found in repo | Looks up pledge by id; repeatable | Service role only |
| send-approval-notification | Open. No caller found (likely DB trigger) | Caller supplies guardian id, bestie name, preview | Service role only |
| send-message-notification | Open. No caller found (likely DB trigger) | Caller picks recipient id | Service role only |
| send-notification-email | Open. Called by broadcast-product-update + admin template preview | Caller supplies subject and recipient → blank subject possible | Service role or admin only |
| send-prayer-notification | Open. Called by guardian/community prayer pages | Caller supplies recipient id, sender name, title | Signed-in only; read details from DB |
| send-bike-pledge-email | Open. No caller found in repo | Looks up pledge by id; repeatable | Service role only |
| send-noj-confirmation-email | Open. Called by ticket checkout/payment functions | Caller supplies details | Service role only |
| send-order-confirmation | Open. Called by payment functions + smoke test | Caller supplies order id and customer email | Service role only |
| send-order-shipped | Open. Called by Vendor Management (admin) + tracking functions | Tracking number from caller → "Tracking: undefined" possible | Service role or admin/vendor of that order |
| send-vendor-order-notification | Open. Called by payment functions + smoke test | Has `recipientOverride` (any address) | Service role only; drop override |
| send-contact-email | Open by design (public contact form); input validated | Low | Keep; add rate limit |
| send-password-reset | Open by design (forgot password) | Low | Keep; add rate limit |
| send-automated-campaign | Any caller; called by sign-up pages and admin | Caller picks trigger and recipient email | Allow public only for sign-up triggers to own email; rest admin/service |
| run-health-check | Open. Emails admins only when critical functions are down | Low | Service role or admin only |
| generate-year-end-summary | Signed-in user (own summary) | Low | None |
| cancel-and-refund-order | Signed-in + role check | Low | None |
| create-vendor-transfer | Signed-in + role check, or service key | Low | None |
| preview-noj-confirmation-email | Signed-in admin | Low | None |
| send-contact-reply | Signed-in admin/owner | Low | None |
| send-batch-year-end-summaries | Service key or admin/owner | Low | None |
| send-sponsorship-receipt | Service key or admin/owner | Low | None |
| send-digest-email | Cron secret, service key or admin | Low | None (Vault follow-up already open) |
| process-newsletter-queue | Cron secret, service key or admin | Low | None |
| process-inbound-email | Signed webhook | Forwards mail whose subject may be blank | When the subject check is added, give blank inbound subjects a fallback first |
| send-digest-email-test, send-test-automated-template, send-test-newsletter | Test secret or admin | Low | None |

Classification is from reading each function's entry checks and repo callers; database-trigger callers
were not confirmed for the functions marked "likely DB trigger".


---

# Follow-up lock-down — 2026-12-09 (owner approved)

Deployed 02:35 UTC. The table above ("Every other function that sends email") is now historical; this section is current.

## Locked

| Function | Who can call it now | Real callers (all still supported) |
|---|---|---|
| prayer-expiry-notifications, send-approval-notification, send-message-notification | Service role key only (401) | none found in site, functions, cron or DB triggers |
| notify-admins-new-message | Service role key only | process-inbound-email — **changed**: sent the publishable key, now sends the service role key |
| notify-rider-new-supporter | Service role key only | stripe-webhook, confirm-bike-pledge (already service key) |
| send-bike-pledge-email | Service role key only | confirm-bike-pledge, check-bike-pledge-cards, process-bike-ride-charges, reconcile-bike-pledges (already service key) |
| send-noj-confirmation-email | Service role key only | stripe-webhook, create-noj-ticket-checkout (already service key) |
| send-order-confirmation | Service role key only | verify-marketplace-payment, e2e-marketplace-smoke-test (already service key) |
| send-vendor-order-notification | Service role key only; `recipientOverride` removed | verify-marketplace-payment, retry-vendor-order-notifications (service key). e2e-marketplace-smoke-test — **changed**: stages 5–6 now always skip, because without the override the call would email the real vendor |
| send-notification-email | Service role key or signed-in admin/owner (401 / 403) | broadcast-product-update (service-key client), Admin email template preview (admin sign-in) |
| send-order-shipped | Service role key or admin/owner | check-printify-status, submit-tracking, printify-webhook (service key), Admin Vendor Management (admin sign-in) |
| notify-admin-assignment | Service role key or admin/owner | Admin Contact Submissions (admin sign-in) |
| run-health-check | Service role key or admin/owner | none found (the admin health page pings functions itself) |
| send-prayer-notification | Signed-in user (or service key). Recipient, sender name and prayer title come from `prayer_requests` / `profiles`. `approved`/`rejected`: caller must be the saved `approved_by` and the status must match. `prayed_for_you`: caller must have a saved `prayer_request_likes` row, not their own prayer, one notice per person per prayer. `pending_approval`: only the author, only to a linked guardian | CommunityPrayers, PrayerApprovals (signed-in; unchanged — extra fields they send are ignored) |
| notify-admin-new-contact | Any site caller, but only for a contact message saved in the last 10 minutes, once per message (`email_audit_log`); details from the saved row. Service key may pass any id | ContactForm (unchanged) |
| send-automated-campaign | Was already gated (service key / admin unrestricted; anonymous only for sign-up triggers to a just-registered address). **Tightened**: a signed-in non-admin may send only `newsletter_signup`, `site_signup`, `subscription_created`, `product_published`, and only to their own address | Auth, VendorAuth, NewsletterSignup, NewsletterPreferences, SponsorshipSuccess, ProductForm (own address), Admin screens, create-user, create-donation-checkout (service key) — unchanged |

## Not locked — needs an owner decision

- **process-event-email-queue, process-event-update-email-queue**: cron jobs 16 and 17 call them every 5 minutes with the
  **publishable key**, and the Event Management page calls them with the user's sign-in. Service-role-only would stop event
  emails. Locking needs the two cron jobs to send an internal credential (a schedule change, not approved) and a decision on
  who may trigger from the Event page. Risk while open is low: an outside call only sends what the schedule would send within 5 minutes.
- **send-contact-email, send-password-reset**: no rate limit added. The backend has no standard rate-limiting primitive; an
  ad-hoc limit (counting recent requests in a table) needs owner confirmation of that trade-off first.

## Subject check
`import "../_shared/emailSubjectGuard.ts";` is now in all 38 email-sending functions (33 added). process-inbound-email
falls back to the thread subject, then "New message", so a forwarded email with an unusable subject is still delivered.
A unit test fails if any function that talks to Resend lacks the import.

## Evidence (refused requests only; no email sent)
- 13 locked functions + send-prayer-notification: GET with no key → 401 (proves new code live; old code would have failed
  on the empty body), POST with publishable key → 401, OPTIONS → 200. prayer-expiry-notifications had 0 eligible prayers
  before its probe; run-health-check was probed last.
- notify-admin-new-contact: GET → 405, no key → 401, empty → 400, never-saved address → 400.
- send-automated-campaign: empty → 400, admin-only trigger with publishable key → 403, sign-up for never-registered address → 403.
- All 20 other redeployed functions answer OPTIONS 200 (boot check).
- Before/after: email_audit_log 1080 → 1080, email_notifications_log 112 → 112, notifications 14311 → 14311,
  automated_campaign_sends 710 → 710. Cron jobs 16/17 succeeded at 02:40 UTC after the deploy.
- Tests: tests/unit/email-send-rules.test.ts (20).
- Not exercised: any accepted path (would send real email), signed-in non-admin refusals (403) and the signed-in prayer
  rules (no test sign-in available), the live subject check (only stub-tested).


---

# Rate limit + event queue status — 2026-12-09 02:51 UTC

## Rate limit (done, live)
- send-contact-email and send-password-reset call `enforceEmailRequestLimit` (`_shared/emailRequestRateLimit.ts`) before
  validation or sending. More than 5 requests from one IP or for one email address in 15 minutes → 429, nothing sent.
- Table `email_request_log` (function name, HMAC-SHA256 of IP, HMAC-SHA256 of lower-cased email, time). No raw IP or
  address is stored. Hash key: secret `EMAIL_RATE_LIMIT_HASH_KEY`. Service role only (RLS on, no policies, anon/authenticated revoked).
- DB function `record_email_request` records every request (refused ones too), returns allowed/refused, and deletes rows
  older than one day on each call — no schedule.
- Not limited: other functions calling with the service role key, and signed-in admins/owners (Admin → Users sends
  password resets for members). If the limiter itself errors, the request is allowed (logged) so real mail is not blocked.
- Evidence (refused requests only): contact ×7 with a different made-up `X-Forwarded-For` each time → 400×5 then 429×2
  (all counted as one IP, so the header cannot be used to dodge the limit); password reset ×7 → 400×5 then 429×2;
  DB self-test → sixth request for one email marker from six different IP markers refused, a different email allowed.
  email_audit_log 1081 → 1081, password_reset_tokens 48 → 48, event queues unchanged. Tests: 25 in email-send-rules.test.ts.

## Event email queues (NOT changed — owner decision needed)
- No safe in-place way exists to make cron jobs 16/17 send the service role key: the vault is empty, the
  `supabase.service_role_key` database setting is not set (job 10 relies on it and therefore sends no key), the key is
  not readable by the agent, and the platform refuses hand-written HTTP cron SQL.
- The supported route is the platform's managed schedules: the job sends a managed internal secret
  (`LOVABLE_CRON_SECRET`, stored by the platform, never in a migration), verified by `_shared/cron-auth.ts`
  (generated; already added). Existing hand-made jobs cannot be converted in place (`update_http_schedule` refused 16 and 17),
  so each would be **replaced**: delete job 16/17, create a managed job with the same name, schedule (*/5) and body ({}).
  The job ids would change. Then both functions accept the managed secret, the service role key, or an admin/owner.
- Until then both functions stay as they are; jobs 16/17 last returned HTTP 200 at 02:50 UTC.

# Event queues locked — 2026-12-09 03:10 UTC

- Stage 1 (02:56): both functions deployed with `requireCronServiceRoleOrAdmin` plus temporary publishable-key acceptance;
  the 03:00 runs of jobs 16/17 returned 200 through the new code.
- Stage 2 (03:01, between runs): a job name cannot exist twice, so each old job was unscheduled and its managed replacement
  created seconds later: job 16 → **27** `process-event-email-queue-job`, job 17 → **28** `process-event-update-email-queue-job`
  (both `*/5 * * * *`, body `{}`). No run was missed or doubled; both queues had 0 unprocessed rows throughout.
- 03:05: first managed runs logged "caller: managed schedule" in both functions.
- Stage 3: temporary publishable-key acceptance removed. Accepted callers: managed schedule secret, service role key,
  signed-in admin/owner. Event Management page calls by a non-admin now get 403; the schedule sends within 5 minutes.
- Job 10 `sync-donation-history-hourly`: was recognised by its `x-schedule` header, not by a key. Replaced on 2026-12-09 by managed job 29 (see "Donation history sync lock" below).
  The function treats ANY request carrying that header as the schedule, so it is open to outside callers (it syncs Stripe
  donation history for all donors; sends no email). Suggested: move it to a managed schedule too.


## Donation history sync lock (2026-12-09)

`sync-donation-history` used to run an all-donor Stripe sync for any request carrying an `x-schedule` header, or an `x-cron-secret` equal to the first 32 characters of the service role key (the guessable JWT header). Both checks are removed.

| Caller | Result |
|---|---|
| Managed schedule secret (job 29) | all-donor sync |
| Exact service role key (constant-time compare) | all-donor sync |
| Signed-in user, any role | own email only (unchanged; DonationHistory.tsx) |
| Anyone else | 401 before any Stripe or database work |

Switch order: function deployed accepting both old and new callers at 21:48 UTC; job 10 unscheduled and managed job 29 created (same name, `0 * * * *`, body `{}`) at 21:49 UTC, between hourly runs; legacy header access removed after the 22:00 UTC managed run succeeded. Sync logic unchanged.
