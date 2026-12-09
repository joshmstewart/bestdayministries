# Architecture rules
- Receipt/summary maintenance and Stripe customer diagnostics authorize before parsing or business work using exact service-key comparison or verified admin/owner JWT plus protected roles; no self-service caller exists, so ordinary users cannot submit recipient/customer IDs.
- Webhook verification uses raw request bytes and constant-time comparison in a shared helper; GitHub is secret-only, and provider enforcement is a separate reviewed change so log-only rollout cannot disrupt deliveries.
- Coffee-page brand artwork uses a dedicated static CDN asset pointer in CoffeeShopHome, keeping page branding independent from menu-item vendor artwork.
- Admin reply files use shared browser/server validation and private storage references resolved by authenticated downloads; the server builds Resend attachments from validated bytes, never caller-provided URLs.
- Test-only handlers authorize with a shared guard before work; CI credentials stay in Node-only helpers and wrappers forward original authorization, preventing browser secret exposure and service-role bypass.
- UserManagement has no credential-based test-account card or provisioning shortcut; normal account management remains separate so test credentials cannot enter browser bundles.
- Menu artwork exceptions are scoped by item IDs in CoffeeShopMenu and share one category poster for related sizes, so adjusting Calvin’s artwork never changes other vendors’ logos.
- Other-member display reads use profiles_public; private profiles remain scoped to own/admin/linked relationships, and friend-code discovery uses authenticated definer RPCs to prevent email enumeration.
- Daily fortune scheduling preserves its existing command and gates the two possible UTC midnight slots by America/Denver local hour, avoiding daylight-saving release delays without changing global cron timezone.
- Joke-category ownership reads and writes use user_joke_categories; deductCoins alone records spending, preventing duplicate ledger entries and invalid store-item references.
- Generator preview updates validate same-collection sticker membership; automatic preview assignment remains null-only and scheduled status functions never write previews, preserving explicit choices.
- SDK CORS imports must use the shared edge CORS extension when browser runtime headers are required, because the SDK header list can lag newer clients.

- LocationAutocomplete must keep one mounted manual input independent of Google; suggestions come only from the places-autocomplete edge function (connector gateway), never from browser Places scripts, because Google auth failures disable inputs it controls.
- Pack cover selection is presentation-only in packCovers/PackOpeningDialog; scratch-card receives only its existing card and collection identifiers so cover variants cannot influence sticker pulls.
- Generator pack-cover URL validation stays inside sticker-admin-api; it only accepts this project's public sticker-images bucket to prevent arbitrary external cover URLs.
- Public funding displays must use aggregate-only funding functions, while donor-row reads remain on authorized own/shared/admin paths, to preserve totals without exposing donor identifiers.

- Public signup roles are allowlisted in the auth lifecycle trigger; trusted create-user assigns privileged roles by atomically replacing only the new default role and recording the authenticated creator, preventing metadata escalation and duplicate-role accounts.
- Daily Five guess validation uses the bundled word list in wordle-guess plus the admin curated list, never an outside dictionary API, because outside dictionaries were incomplete and unreliable.
- Email queue processors accept only the exact service role key (shared internalCallerAuth) before reading a queue, because public function names plus the publishable key let outsiders flush queues.
- Functions that announce a user action by email (NOJ admin alert, vendor application) verify the caller and build the email from saved database rows, once per row, never from request fields, to prevent blank or forged emails.
- Email-sending functions import the shared emailSubjectGuard side-effect module (any new or edited one must), which blocks Resend requests with a missing, blank or "undefined" subject at the fetch layer so no send path can bypass it.

## AI models

Every AI model id lives in `supabase/functions/_shared/aiModels.ts`. Edge functions use `AI_MODELS.chat` or `AI_MODELS.image` and call the gateway through `aiGatewayFetch`. Never write a model id anywhere else; a test fails if you do. The daily "AI model freshness" workflow moves these to the newest models by itself.
- Internal email senders gate with internalCallerAuth (requireServiceRole, or requireServiceRoleOrAdmin for admin screens) before reading the request; function-to-function calls send the service role key, never the publishable key, so outside callers cannot trigger sends.
- Scheduled queue processors that admin screens also run (the two event email queues) gate with requireCronServiceRoleOrAdmin and are called by platform-managed schedules, never the publishable key; replace such a job by unscheduling and recreating it between runs, because job names cannot coexist.
- Public email functions (send-contact-email, send-password-reset) call enforceEmailRequestLimit before validating or sending; it stores only keyed hashes in email_request_log and cleans rows inside record_email_request, so no schedule or raw address is needed.
- sync-donation-history runs the all-donor sync only for the managed schedule secret or the exact service role key (shared helpers); a signed-in user, admins included, syncs only their own email; never recognise a schedule by a plain header, because anyone can send one.
