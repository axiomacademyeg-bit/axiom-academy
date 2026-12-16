# Supabase backend: local setup

Student accounts, file uploads and the admin CRM for Axiom Academy.

## Prerequisites
- Docker Desktop (running)
- Node 20+ (the Supabase CLI runs through `npx`, so you don't need to install it globally)

## First run
```bash
npx supabase init          # creates supabase/config.toml; keeps the existing migrations/ and seed.sql
npx supabase start         # starts Postgres, Auth, Storage and Studio in Docker
npx supabase db reset      # applies migrations/ and then seed.sql
npx supabase status        # prints API URL + anon key
cp .env.example .env.local # paste the API URL + anon key from `status`
npm run dev
```

| URL | What |
|---|---|
| http://localhost:5173/login | Sign in (magic link or Google) |
| http://localhost:5173/dashboard | Student area |
| http://localhost:5173/admin | CRM (admins only) |
| http://127.0.0.1:54323 | Supabase Studio |
| http://127.0.0.1:54324 | Inbucket: local inbox where magic-link emails land |

Seeded users. To sign in as one, request a code, then open the email in Inbucket and either type the 6-digit code or click the link:

| Email | Role |
|---|---|
| `admin@axiom.test` | admin |
| `tutor@axiom.test` | tutor (assigned to student1) |
| `student1@axiom.test`, `student2@axiom.test` | students |

## Auth settings (`supabase/config.toml`)
```toml
[auth]
site_url = "http://localhost:5173"
additional_redirect_urls = ["http://localhost:5173/login"]

[auth.email]
otp_length = 6

[auth.email.template.magic_link]
subject = "Your Axiom Academy sign-in code"
content_path = "./supabase/templates/magic-link.html"

[auth.email.template.confirmation]
subject = "Welcome to Axiom Academy — your code"
content_path = "./supabase/templates/confirm-signup.html"

[auth.external.google]
enabled = true
client_id = "env(GOOGLE_CLIENT_ID)"
secret = "env(GOOGLE_CLIENT_SECRET)"
```
Create the OAuth client in Google Cloud Console. Add `http://127.0.0.1:54321/auth/v1/callback` as an authorized redirect URI. Then restart with `npx supabase stop && npx supabase start`.

Facebook login is built but hidden. To turn it on, set `VITE_AUTH_FACEBOOK=1` and configure the provider (`[auth.external.facebook]`).

The sign-in flow follows the one in the Hayah Travels site:
- **Sign in and Register tabs.** Register also asks for the person's name.
- **One email, two ways in.** The email has a 6-digit code and a link, and either one works. The code is useful when the link opens in a different browser on a phone.
- **Clear error messages** for expired links and for asking for codes too fast.
- **A safe `?next=` redirect.** Only `/dashboard` and `/admin` paths are accepted, so the redirect can't send anyone off-site.

## Roles and staff invites
- Every new signup becomes a `student`. Signup metadata can't set the role.
- **Staff invites** work like Hayah's. In **Admin → Students → Staff invites**, enter an email and choose tutor or admin. That person gets the role the first time they sign in with that email. If they already have an account, they're promoted straight away.
- **First admin (one time only).** Run this in Studio's SQL editor, then sign in with that email:
  ```sql
  insert into public.staff_invites (email, role) values ('you@example.com', 'admin');
  ```
  This replaces Hayah's `ADMIN_OWNER_EMAIL` and service-role bootstrap. This site has no server, so no service-role key is ever needed.
- An admin assigns a tutor to a student in **Admin → Students**. Tutors see only the students assigned to them.

## Files
- Private bucket `student-materials`. Each file is stored at `<student_id>/<subject_id>/<file_id>.<ext>`.
- The name the student gave the file is stored only in `files.original_name`.
- Allowed types: pdf, docx, pptx, xlsx, images and zip, up to 50 MB each. The bucket, the `files` table checks and the client all enforce these limits.
- To upload, the client first inserts the `files` row (the database validates the path, type and size), then uploads to that exact path. The storage policy rejects any upload that has no matching row.
- Downloads use signed URLs that expire after 60 seconds.

## Admin WhatsApp voice notes

The admin CRM has a bottom AI assistant tab available on every page. The
`admin-assistant` function verifies the signed-in user is an admin and uses the
same Haiku tool loop as WhatsApp. Replies stay inside the CRM; requested outbound
actions still use their normal WhatsApp routes. Explicit requests for routine messages execute directly for text/CRM commands; suggestions and messages with booking/financial commitments require approval. Other changes always require approval. Voice commands retain the confirmation step. The model resolves intent and routine-message eligibility; code limits direct execution to the two messaging tools. Duplicate tool calls within a turn are deduplicated, and pending actions share one confirmation prompt. Each admin's
CRM history is stored under `crm:<user id>`, separate from WhatsApp. Approvals
expire after 30 minutes and are claimed atomically, preventing duplicate sends.
The CRM composer supports microphone recording (up to two minutes) and audio-file
uploads (up to 10 MB). Admin-authenticated multipart requests to `admin-assistant`
return a transcription only; they never invoke CRM tools or approve actions.
The user reviews/edits the draft and presses Send. Raw CRM recordings are not
stored; sent transcripts use the normal conversation log. Microphone permission
is requested only when recording starts, and tracks stop on finish/cancel/close.

```bash
deno test --no-config --node-modules-dir=none --no-lock --allow-env supabase/tests/crm_assistant_test.ts
npx supabase db query --remote --yes -f supabase/tests/crm_approval_test.sql
```

The SQL test rolls back all its rows and executes no external actions. Generated
schema types live in `src/lib/database.generated.ts`; `database.types.ts` retains
the portal's existing compatibility aliases.

Tutor communication always uses the neutral Tutoring line. The public Axiom
receptionist does not answer saved tutors, and `academyText` blocks AI/admin-agent
sends to tutor numbers or fails closed if the role lookup fails. Tutors who write
to the public number are logged and flagged to the admin for contact on Tutoring.
Manual messages sent directly from the phone app are outside this API guard.

The Tutoring number also provides neutral conversational support to unknown
contacts and students without active assignments, including voice notes. Student
greetings get conversational replies even with an active assignment. Assignment
messages still use the existing moderated relay; private admin commands keep
their separate route. All support replies use the Tutoring number and are filtered
to remove branding and contact details. Unknown contacts still trigger the
existing rate-limited admin heads-up. This replaces the earlier silence rule
for unknown callers at the owner's request.

Both conversational routes collect assignment briefs in first-person wording
on Ahmed's behalf, without telling students to contact Ahmed separately. Requests
and stated deadlines are saved in CRM Leads notes. Documents/images sent in chat
(up to 10 MB) are downloaded with limits, uploaded to private Google Drive files,
and linked in Leads notes and WhatsApp history. No sharing permission is created
and no tutor is notified. These are intake records for review, not confirmed paid
work or tutor assignments. Students can alternatively create the formal assignment
and upload larger files in the app under Assignments. Files are received and stored;
their contents are not automatically analysed by this intake path.

```bash
deno test --no-config --node-modules-dir=none --no-lock --allow-env supabase/tests/academy_routing_test.ts
deno test --no-config --node-modules-dir=none --no-lock --allow-env supabase/tests/tutoring_chat_test.ts
```

The admin assistant on the Tutoring number accepts text and voice notes. Audio is
downloaded from Meta in memory (up to 10 MB), transcribed in its original language
using the existing `GEMINI_API_KEY`, and passed to the Claude Haiku conversation
and CRM tools. No additional API key is needed. Transcripts are saved in
`whatsapp_inbox.body`; this integration does not store the raw audio.

Unclear audio asks the admin to resend or type their message. A spoken confirmation
cannot execute a pending action: type `yes` to confirm. Voice cancellation works.
The public Axiom receptionist also transcribes voice notes and answers them
through its usual Haiku conversation. Its staff takeover pause is respected.
Voice transcription is not enabled for the tutor/student relay.

Tests mock Meta/Gemini and send no outbound messages:

```bash
deno test --no-config --node-modules-dir=none --no-lock --allow-env supabase/tests/voice_test.ts supabase/tests/academy_voice_test.ts
deno check --no-config --node-modules-dir=none --no-lock supabase/functions/whatsapp-webhook/index.ts
```

Deploy `whatsapp-webhook` with `--no-verify-jwt`. Send a real voice note from the
saved admin number to verify Meta delivery and live transcription after deployment.

## Testing RLS
```bash
psql "$(npx supabase status -o env | grep DB_URL | cut -d= -f2- | tr -d '"')" \
  -v ON_ERROR_STOP=1 -f supabase/tests/rls_test.sql
```
The test runs 70 checks covering anon, two students, a tutor, an admin and staff invites. It runs inside a transaction that is rolled back, and it stops with `FAIL: ...` at the first broken rule.

Without Docker, you can run the same suite against plain Postgres. `tests/local_stub.sql` fakes the `auth` and `storage` schemas:
```bash
createdb pa_test
for f in supabase/tests/local_stub.sql supabase/migrations/*.sql supabase/seed.sql supabase/tests/rls_test.sql; do
  psql -d pa_test -v ON_ERROR_STOP=1 -q -f "$f" || break
done
```

## Adding tables later
`20261031000002_auth_and_rls.sql` revokes the default grants once, when it runs. Any table you add later must enable RLS and set its own `grant` lines in its migration.

After a schema change, regenerate the types:
```bash
npx supabase gen types typescript --local > src/lib/database.generated.ts
```

## Going live (only when you decide to)
1. `npx supabase link --project-ref <ref>`, then `npx supabase db push`. Do **not** run `seed.sql` against production.
2. In the Supabase dashboard:
   - **Auth → URL configuration:** set the site URL to `https://axiomacademyeg.com`. Add `/login` as a redirect URL on both `http://localhost:5173` and `https://axiomacademyeg.com`.
   - Enable **Google** as a provider.
   - **Auth → Emails → Templates:** paste `templates/magic-link.html` into Magic Link and `templates/confirm-signup.html` into Confirm signup.
3. In Cloudflare, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as build-time environment variables.

## WhatsApp archive and attachments

Chat history stores text, voice transcripts, message types and file references; it
is not a binary media backup. Raw voice audio is processed transiently and is not
stored. Course files, assignment briefs, session notes and tutor deliveries use
Google Drive, with metadata/links in Supabase and no extra binary chat copy.
Existing assignment relay and tutor session-note routes remain available.

General chat image/document intake now checks filename, caption and recent text
history before downloading anything. Only explicitly identified academic work
files are uploaded, including briefs from prospective students without accounts.
Unclear/unrelated attachments or classifier/history failures do not trigger a
media download or Drive upload; the sender is asked to resend academic files with
the subject/purpose. This is a text-context classification, not content analysis
or a guarantee that every attachment is categorized correctly. Other attachment
types are not archived. Existing files are not deleted by this change.

## Temporary WhatsApp reply pause

`assistant_state.whatsapp_replies_paused = 'true'` pauses inbound processing on
both WhatsApp lines. Incoming text/captions/type and outgoing phone-app echoes
continue to be logged; no agent, inbound relay, media upload or voice transcription
runs for those incoming messages. Independently scheduled reminders remain active.
Set the value to `'false'` to resume new incoming messages. Paused messages are not
automatically replayed. A pause-state lookup error also suppresses inbound replies.
The CRM assistant is separate and remains available. Already-running invocations
may finish after the pause is enabled.

## Tutors without email

Admin → Team → Add tutor accepts a full name and WhatsApp number with no email.
Email is explicitly optional; omitting it requires a valid international WhatsApp
number. The backend creates a phone-based Auth identity and tutor profile without
sending an SMS or email. Existing matching phone profiles are reused. Email-based
creation and staff invitations retain their existing behavior. Tutor removal still
deletes the backing Auth user. No schema change or placeholder email is required.
The WhatsApp reply pause is independent and is not changed by adding tutors.

```bash
deno test --no-config --node-modules-dir=none --no-lock --allow-env supabase/tests/add_tutor_test.ts
```

## Offline conversation policy experiment

See [evals/README.md](evals/README.md) for the 4 November comparison using the same
Haiku model: anonymized fixtures, original failures, held-out results, token counts
and limitations. The candidate policy is not connected to live sending; the
WhatsApp pause remains enabled. The temporary evaluation endpoint was deleted.

The [multi-turn follow-up](evals/MULTITURN-REPORT.md) adds generated reply history,
held-out conversations, model-effort comparisons and code-only ownership/task/
execution guards. Raw decisions, text quality and deployment readiness are
reported separately. This remains offline experimental work; it does not resume
WhatsApp agents or connect the candidate to sending.

## Emergency stop from the CRM

Every Admin page shows a sticky WhatsApp auto-reply control. **Stop replies now**
is a one-click admin-only action; it needs no chat confirmation or model call.
It writes the existing `assistant_state.whatsapp_replies_paused` flag and reads
it back before displaying success. Status refreshes on focus and every 20 seconds
while the tab is visible. Unknown/error state is never shown as a successful stop.
A separate Start replies button requires an explicit inline confirmation and uses the admin-only resume_whatsapp action with confirm_resume=true. It resumes the current live responder, not the experimental policy. Deploying the controls does not change the current pause state.

`admin-assistant` exposes `whatsapp_status` and `pause_whatsapp` only after checking
the signed-in user's admin role. The control does not stop scheduled reminders,
CRM chat or explicit operational tasks. Incoming WhatsApp text remains logged.
Receptionist, private conversational and admin WhatsApp replies recheck the flag
at send time without caching; failed reads suppress replies. Inbound automatic
acknowledgements also check it, and assignment AI auto-answers generated during a
stop are discarded. It cannot recall a request already accepted by Meta or make
the final database-read/network-send window atomic.

```bash
deno test --no-config --node-modules-dir=none --no-lock --allow-env supabase/tests/whatsapp_control_test.ts
```

The stop control remains clickable when already paused, to re-confirm the state.
Every click immediately shows a pending message/spinner; success displays the
confirmation time. Stop requests time out after 15 seconds, show an unconfirmed
error and allow retry, rather than leaving the UI indefinitely busy. Browser QA
with mocked API/auth covered slow success, existing pause, failure, timeout and
390px mobile layout without sending messages or changing production data.
A separate 15-second UI watchdog also releases the button if the API client or
authentication promise stalls before the network request starts. Browser QA
verified this with a deliberately never-resolving client call.

Start and Stop share immediate progress, a read-back confirmation and a 15-second
UI watchdog. Start can be cancelled before making any request; failed/unknown
state offers Refresh status. Paused messages are not replayed on restart. Browser
QA with mocked state covered cancel, start, stop after start, failed start and
mobile confirmation; the production agent was not resumed during verification.

## Session confirmation automatically notifies the tutor

`confirmSession` now saves the scheduled session and invokes the shared
`session-tutor.ts` delivery path, used by both the CRM and admin assistant.
The existing `send-to-tutor` endpoint uses the same path for manual sends/retries.
Confirm no longer depends on clicking Send to tutor first. It reports separate
Zoom, student-email and tutor-notification outcomes; the CRM reloads saved state
and keeps partial-failure warnings visible. The UI also shows progress while
preparing/sending details. No existing bookings are automatically replayed by
this deployment, and ended sessions do not generate late tutor briefs.

Tutor notifications are operational and independent of the AI reply pause. They
use only the neutral Tutoring number and neutral Drive account, first student
name, sanitized brief, subject, tutor-local appointment time, duration and the
view-only material folder. Direct and reused material links are deduplicated.
Within a recent inbound WhatsApp window a deterministic text is sent; otherwise
the approved `tutor_new_session` template is used. Both Arabic/English templates,
their seven body parameters and folder button, the neutral sender name and Drive
connection/owner were checked read-only in production during this fix.

Migrations 29–30 add a service-written/admin-readable notification receipt per
session/tutor/brief fingerprint. Simultaneous or repeated confirmations do not
repeat an accepted send. A changed time, duration, note or material list creates
a new fingerprint. Explicit provider rejection is retryable and reuses a ready
Drive folder; an uncertain network result is not retried automatically. A stale
processing/uncertain receipt needs review before recovery; there is no automatic
lease takeover. The manual WhatsApp fallback is not opened for uncertain/in-flight
notifications and uses server-sanitized text after a definite rejection. Opening
WhatsApp is not marked as sent.

`sent`/`ok` means Meta accepted the request and returned a message ID, not proof
that the recipient read or received it. Delivery-status webhooks are not mapped
into these receipts by this change. The existing seven-day tutor-folder cleanup
still applies. Tutor notifications contain no early Zoom link; the existing
five-minute reminder sends that separately.

```bash
deno test --no-config --node-modules-dir=none --no-lock --allow-env supabase/tests/session_tutor_test.ts
```

Validation: 104 backend tests passed, including 12 notification cases covering
concurrency, repeated confirms, time changes, file deduplication, paused AI,
provider rejection, folder reuse, uncertain delivery and student-email failure.
Mocked browser QA covered one-click confirmation, progress, refreshed booking,
tutor failure/uncertainty warnings and no blind manual WhatsApp fallback. No real
tutor/student message was sent during verification. The temporary read-only
configuration-check function was deleted after use.

## Session time coordination (2026-11-04)

Confirm & notify tutor starts a durable agreement thread. Existing appointments stay confirmed;
newly assigned appointments wait for the tutor before the final student confirmation email.
If an administrator chooses a new time, the student must also accept it; tutor acceptance alone
does not finalize that time.
The tutor may accept the original time or propose an alternative. Alternatives are sent to the
other participant, who can accept or counter. Students can also respond in Dashboard → Sessions.

`coordinate_session` is service-only. It locks the booking, checks participant/revision, and
serializes overlapping tutor/student acceptances before changing the time. Two proposal rounds or an acceptance conflict require admin review.
12 hours without agreement or a proposed time less than 30 minutes away alert the admin
while leaving the thread open for participant replies.
Admin session details include coordination history and an explicit “both parties agree” resolution.
Direct edits invalidate outstanding offers. Reminders and after-session note requests require
`schedule_state = confirmed`; Zoom synchronization finishes before reminders are released.

`session_coordination_jobs` claims outbound work once. Failed or interrupted sends are surfaced
to the owner, not blindly resent. Natural-language scheduling uses the existing Haiku model;
ambiguous dates/hours require clarification. WhatsApp acceptance must quote the current offer
or include its S-reference and revision. An unquoted yes asks for scoped confirmation.
The global WhatsApp stop switch suppresses coordination replies and queued work.

Deploy `session-coordination` with `--no-verify-jwt` (it validates the caller with Auth and checks ownership server-side),
`whatsapp-webhook` and `zoom-confirm` with `--no-verify-jwt` (their existing signature/admin checks),
plus `session-reminders`, `send-to-tutor`, and `admin-assistant` whenever shared coordination or
confirmation code changes. Preserve the reminder endpoint's existing cron-secret authentication.
The neutral WABA uses utility templates `session_time_offer` and `session_time_agreed` (en).
Students with a recent public-line inbound receive scheduling text from that same public number.
Tutors always receive neutral-line messages. Plain text requires a recent inbound on the selected
number; outside that window only approved templates are attempted. Student offers also go by email
with a dashboard response link. A known template rejection is retried after 15 minutes or after a new
inbound opens the chat; email is not resent. Unknown delivery never triggers an automatic resend. Unknown delivery is never automatically retried.

Validation: `supabase/tests/session_coordination_test.sql` runs inside BEGIN/ROLLBACK,
using existing participant IDs and temporary appointments; it commits no bookings or notifications.
Deno routing tests mock all external requests; no live tutor/student messages are sent by tests.

Provider status callbacks are stored in `whatsapp_delivery_receipts`, independently of the AI pause.
`session_coordination_jobs.delivery_state` distinguishes API acceptance, sent, delivered, read and
failed states. Delivery errors are retained and the owner is alerted. Receipts arriving before the
worker saves the message ID are reconciled afterwards; delayed statuses cannot downgrade read or
delivered messages. `supabase/tests/whatsapp_delivery_test.sql` validates this with rolled-back rows.


## Isolated local ICP agent (2026-11-05)

Migrations 58–59 add ICP-only tables, RLS/column grants, fixed transactional RPCs,
and the service-only `icp_claim_outreach` function. RPCs execute as the non-login
`icp_agent` role. The laptop has no SQL credentials or service-role key; it holds
only the `ICP_AGENT_GATEWAY_TOKEN` for fixed ICP gateway routes. The execution
role cannot access operational website records. Do not enable its SQL login.

The Python workspace is `/Users/ahmedradwan/Downloads/ICP Axiom`; its
`SOCIAL_PIPELINE.md` documents commands, approval, credentials and recovery.
`icp-outreach` uses the existing server-side Resend key. Deploy with
`--no-verify-jwt`; its own token authentication is mandatory. `/database-health`
checks role isolation, `/prospects` performs only the fixed upsert, `/health`
checks sender configuration, and `/send` requires an approved/consented queue ID.
Uncertain deliveries are never automatically retried. There is no ICP admin UI yet.

```sh
deno test --node-modules-dir=none -A tests/icp_outreach_test.ts
npx supabase db query --remote --yes -f supabase/tests/icp_isolation_test.sql
```

The SQL test uses rollback and sends nothing. Migrations 58–59 were applied by
this task; migration 57 appeared pending and was intentionally excluded.

## WhatsApp ad conversion measurement (2026-11-08)

Migration 71 and the deployed webhook capture campaign referrals securely. Purchase delivery is disabled pending a dedicated Meta credential, WABA/dataset association and real end-to-end verification. See [the integration handoff](../docs/whatsapp-ad-conversions.md) for attribution rules, payment paths, tests and the exact remaining steps. Never enable the worker based on simulated tests alone.
