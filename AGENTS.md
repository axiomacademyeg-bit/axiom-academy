# AGENTS.md — Axiom Academy platform
_Last updated: 2026-12-17_

Single source of truth for this repo. Keep it updated in the same commit as any change, and bump the date.

## What this is
Axiom Academy (أكسيوم أكاديمي): online 1-on-1 tutoring on Zoom for Egyptian private and national (ahleya) university students, Foundation year especially. Brand book: `brand/BRAND.md` and `brand/tokens.json`.
Stack: React + Vite website, student app and admin CRM; Supabase (Postgres, Edge Functions, Realtime); WhatsApp Cloud API agent; Capacitor iOS/Android apps; Cloudflare deploy.

## Hard rule: brand isolation
Axiom is a fully independent business. The code, data, accounts, assets and copy must never mention, link to or share an identifier with any other academy.
- `npm run build` runs `scripts/brand-guard.mjs` first. It **fails the build** on any trace of another brand: name, domain, Supabase project, Meta/Apple ids, phone numbers or palette. Never weaken it. If it fires, fix the source.
- Every account is Axiom's own: Supabase project, Meta Business portfolio (Page, Instagram, WABA, number, app, Pixel), Apple/Google developer, Firebase, Resend domain, Zoom, Google Drive, payment provider.
- Tutor-facing text never names the academy. The filters in `_shared/relay.ts`, `conversation-policy.ts`, `outbound-review.ts` and `zoom-links.ts` strip `axiom` and `أكسيوم`.

## Naming in code
- "academy line" is the main student WhatsApp number: tables `academy_messages` and `academy_threads`, `_shared/academy.ts`, and line value `'academy'`.
- "tutoring line" is the neutral number for tutors.

## Placeholders to fill (Phase 0 accounts)
| Placeholder | Where | Value |
|---|---|---|
| Supabase ref | `.env.local`, migration …018 | `hlliwyksbgbafjnjgtmv` (eu-west-1, Axiom account). All 75 migrations applied 2026-12-17 via the Management API. Token in `~/.config/axiom/supabase.env` |
| `__WA_PHONE_ID__` / `__WA_WABA_ID__` | migrations `…071`/`…072`, `_shared/whatsapp-conversions.ts`, tests | Axiom WhatsApp number / WABA |
| `__META_APP_ID__` | `_shared/whatsapp-conversion-operations.ts` | Axiom Meta app |
| `__LEAD_FORM_ID__` | `meta-leads-webhook/index.ts` | Axiom lead form |
| `201100359496` | config, prompts | Axiom WhatsApp number (E.164) |
| `201000000001` | former secondary contact | decide or remove |
| `APP_STORE_URL` / `APK_URL` (empty) | `src/portal/InstallPage.tsx` | after the apps ship |
| Instagram `@axiomacademy` | `src/config.ts` | confirm the handle |

## Status
- **Phase 1 (done, 2026-12-16):** codebase copied with no history. Brand renamed (EN + AR), ids replaced with placeholders, old branded images, APK and native projects removed, Axiom icons added, palette mapped to Axiom tokens, brand guard added, and the build is green.
- **Phase 2 (in progress):** first static mockup at `design/home-preview.html` (Arabic home, no prices shown: price depends on group size and number of sessions; WhatsApp +201100359496).
  Remaining: full website redesign on the Axiom brand (Sora/Questrial/Alexandria, charcoal/lime, flat). Pages: Home, Subjects, Foundation year, Pricing, Tutors, Book. Egyptian Arabic copy. New OG image.
- **Phase 3:** adapt the backend and agent for Egypt. Brand guard "soft" counts track what is left: AED/Ziina → EGP provider, GCC wording → Egyptian universities, Cairo timezone, Egyptian dialect prompts, tutor pay vs 800 EGP/hr price.
- **Phase 4:** native apps (`npx cap add ios/android`, bundle `com.axiomacademyeg.app`, new Firebase).
- **Phase 5:** WhatsApp templates, Lead Ads, end-to-end test, launch.

## Live site (Cloudflare Pages `axiom-academy`, axiomacademyeg.com)
- `/` = `design/motion/index.html`. The React build's index.html is shipped as `portal.html`; `_redirects` rewrites `/login`, `/dashboard*`, `/admin*` to `/portal` (200). Prerendered `/ar`, `/subjects`, `/app`, `/privacy` still come from the old React pages.
- Deploy: `npm run build`, copy `dist` (minus wrangler.json) to a folder, rename index.html → portal.html, add design index.html + img + `_redirects`, then `npx wrangler pages deploy <dir> --project-name axiom-academy --branch main` with `~/.config/axiom/cloudflare.env` loaded.
- Portal skin: `src/portal/axiom.css` (imported by Shell, AdminApp, StudentApp) overrides the inherited glass look: charcoal/lime, Tomorrow + Chakra Petch + Noto Kufi Arabic/Reem Kufi, pixel-grid backdrop, Axiom mark in `LogoMark`. CRM/student CSS light colours were mapped to dark tokens. Dashboard v2 (bottom of axiom.css): HUD layer — grid backdrop on `.main`, lime corner ticks on `.panel`/`.kpi`, mono uppercase labels, lime KPI values, lime active nav rail, square chips/pills; fallbacks for `--surface`/`--paper`/`--border` etc. defined on `.crm`. Never put `#fff` text on `--burgundy` (it is lime now). Student portal: `src/portal/student/axiom-student.css` (imported last in StudentApp) replaces the inherited paper-planner look (cream panels, red margin, ink shadows, handwritten stamps) with the same HUD; `planner.css` still holds the layout.
- **Deploy = `bash scripts/deploy-site.sh`** (never assemble by hand). It stops if `npm run build` fails — brand-guard also scans AGENTS.md, so never write the old brand name here. It ships only portal files + design/motion as `/`; `/ar` and `/subjects/*` 301 to `/`. Prerender renders only `/privacy` and `/delete-account`; `Root.tsx` sends any non-portal web path to `/` with a full page load and the portal logo is a plain `<a href="/">`, so the inherited marketing pages (App, ArabicHomePage, SubjectPage) can never render. Portal shell `index.html` is noindex with no Gulf JSON-LD; privacy/terms cite Egyptian law.
- **No assignments in Axiom (2026-12-17):** live sessions only. Removed: admin Assignments page + nav + request tree in Chats + student section in Students, student Assignments page + nav, public Assignment Help / Capstone cards, SampleGallery, legal/hint copy, `SubmitAssignmentRequest` analytics. Admin/student loaders no longer query assignment tables (`tasks`/`messages` etc. stay `[]`). Bot: KB + SYSTEM say we never take assignments; `brain.ts` create_request kind is `session` only; `readyIntake` drops non-session intakes; academy chat intake save disabled. Assignment tables, `assignments` function (still used for Ziina payment links) and assignment-state/flow code remain but are dormant; assignment emails in relay.ts can no longer fire.
- Supabase auth site_url = https://axiomacademyeg.com. Edge Functions NOT deployed yet; all transactional emails (session confirmed, starting in 5 min, recording ready ×2, recording expiring, tutor notes, time proposal, assignment messages/delivered/held, Meta lead alert) render through `supabase/functions/_shared/email-shell.ts` (terminal look, same as auth emails) — never inline per-function email HTML again; Auth email: Resend domain axiomacademyeg.com verified (eu-west-1); Supabase SMTP = smtp.resend.com:465, sender `Axiom Academy <hello@axiomacademyeg.com>`, 100 emails/h; terminal-style (AXIOM_OS window, $ prompts, ACCESS_CODE block) table-based dark templates (source: `scripts/auth-email-templates.py`, logo `public/email-logo.png`; push with `python3 scripts/auth-email-templates.py push` → PATCH config/auth) on magic_link, confirmation, reauthentication (code) and invite, recovery, email_change (button) (key in `~/.config/axiom/resend.env`).

## Commands
- `npm run build`: runs the brand guard, then tsc and vite build, then prerender.
- `node scripts/brand-guard.mjs`: runs the brand check alone.

- **Student onboarding + library (2026-12-17):** `src/portal/student/Onboarding.tsx` — students with no name/phone/university get a full-screen setup (EG phone default, Egyptian university suggestions) before the dashboard; then a 3-step start tour (localStorage `axiom_tour_done`). "My materials" is now "My library": `Materials.tsx` renders subjects as books on a shelf (exam countdown on the spine); clicking a book opens its folder. Styles at the end of `axiom-student.css`.
- **Add-course form (2026-12-17):** no course code, no exact midterm/final dates. Asks `subjects.level_score` (1–10, migration 077; old `level` unused) and `subjects.exam_window` (this_week/two_weeks/this_month/unsure, with `exam_window_set_at`) — migration 076. Optional syllabus upload goes in as the course's first file. Shelf countdown uses an exact exam if one was added inside the book, else the window; score ≤3 shows an amber marker on the spine.
- **Materials on Drive (2026-12-17):** owner wants Axiom files on the same Google account as before (that is where the storage is). Axiom's root folder is "Axiom Academy" so it never mixes with the other folder. Needs secrets GOOGLE_DRIVE_CLIENT_ID / _SECRET / _REFRESH_TOKEN — owner chose (2026-12-17) to reuse the existing Drive OAuth client on that same Google account; everything lives under the "Axiom Academy" root folder, Secrets copied from the old project on 2026-12-17 (temporary function, deleted right after); `materials` deployed.
- **service_role grants (migration 078, 2026-12-17):** this project's service_role had no privileges on 25 public tables, so every server function write failed (first seen as Drive uploads: file reached Drive, `files` insert got 403). Granted all + default privileges.
- **Subject folder sections (migration 079, 2026-12-17):** an opened course has 3 tabs: My files (`files.from_tutor = false`), From Axiom (`from_tutor = true`; students cannot delete these, RLS + materials delete action), Sessions (sessions with that `subject_id`: tutor `notes`, the student's own `sessions.student_notes` saved via RPC `set_session_student_notes`, recording, attached files). Staff add files from Admin → Students → a course → "Add file": `materials` start/finish with `student_id` (admin or `is_tutor_of`), Drive appProperty `by`, row inserted with `from_tutor = true`.
- **Recordings → Drive + protected playback (migration 080, `workers/media`, 2026-12-17):** Cloudflare Worker `axiom-media` at media.axiomacademyeg.com (owner chose Cloudflare so video traffic never passes through Supabase). Cron every minute: polls Zoom (shared Zoom account, same exception as Drive; its webhook points elsewhere) for sessions ended 10+ min ago, queues the main MP4 in `recording_transfers`, streams it Zoom → Drive in 64 MB resumable chunks (lease via `updated_at`, resumes across runs) into "Axiom Academy"/<student>/, sets `sessions.recording_drive_id`, trashes it on Zoom. Playback: `POST /token {session_id}` with the student's JWT → 10-minute HMAC URL `/v/<session>.<user>.<exp>.<sig>` (only that student or admin), streamed from Drive with Range, no-store, no download; `RecordingPlayer.tsx` renews it while watching, `nodownload`, no PiP/right-click, faint Axiom mark (owner chose the logo, not the student's name). Deploy: `cd workers/media && set -a; . ~/.config/axiom/cloudflare.env; set +a; ../../node_modules/.bin/wrangler deploy -c wrangler.toml` (repo wrangler; npx latest needs newer Node). Secrets set with `wrangler secret bulk` (8, listed in wrangler.toml). workers.dev subdomain `axiomacademyeg` registered (Cloudflare needs it for crons). Still to do: screen-capture block in the native apps (Android FLAG_SECURE, iOS capture detection) — needs an app release.
