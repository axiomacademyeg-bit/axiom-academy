# Tutor Dashboard Live/Lab Test Report (Phases 1–4)

_Tested: 2026-12-20 on commit `89f9f0e` (`main`). Mode: review & test only — no code modified._

## Environment note
- **Live DB check (read-only):** Only one session exists for the two test accounts (`appreview@axiomacademyeg.com` / `مدرّس تجريبي (Test)`): `S-1012` (`ae669f86-8753-4857-a0c6-513ff820fe04`), which is `status = cancelled` and `is_test = false`. Per safety rules, no live session was modified and **no file was uploaded to the shared Google Drive**.
- **Full end-to-end tests** ran in the local lab (`supabase/tests/lab/up.sh`: real Postgres + all migrations including `088`, real Edge Functions, real Vite dev server, headless Chrome with temp profile; WhatsApp/Zoom/Drive faked).
- Test data seeded in the local lab included a student with surname, phone, email, payment amount/currency/URL/proof ID (`Salma Hassan`, `201012345678`, `salma.private@local.test`, `350`/`400 EGP`), plus a second student (`Omar ElSayed`, `201099998888`) taught only by a different tutor (`Nour Test`).
- Note: `mySessions()` in `supabase/functions/tutor/index.ts` filters `.eq('is_test', false)`, so lab sessions used `is_test = false` inside the local throwaway DB.

## Step-by-step results

| Step | Check | Result | Evidence |
|---|---|---|---|
| A1 | `/tutor` layout: desktop sidebar (1280px) & phone bottom bar (390px), EN (LTR) & AR (RTL) | **PASS** (minor AR heading clip — see Bug #5) | `a3-tutor-en-desktop-schedule-list.png`, `a3-tutor-ar-phone-schedule-list.png` |
| A2 | Home: next session with countdown & Zoom, needs reply, unread questions, missing notes | **PASS** (bare `/tutor` auto-jumped to `/tutor/questions` when unread = 1, as designed) | `a2-tutor-en-desktop-after-bare-tutor.png` |
| A3 | `/tutor/schedule`: list view & week view (Saturday first, 19–25 Dec 2026), opens session | **PASS** | `a3-tutor-en-desktop-schedule-list.png`, `a3-tutor-en-desktop-schedule-week.png`, `a3-tutor-ar-phone-schedule-week.png` |
| A4 | `/tutor/sessions/<id>`: save notes (Covered / Practise / Next), reload, save twice (no duplicate, WhatsApp note preserved) | **PASS** (status 200, `[Dashboard]` count = 1, WhatsApp note kept; timestamp corrupted by `hardFilter` — see Bug #2) | `a4-tutor-en-desktop-session.png` |
| A5 | File upload validation: `.exe` refused (`unsupported_type`, 400), >20 MB refused (`too_large`, 400). Live Drive upload skipped (no `is_test` session on live) | **PARTIAL / PASS (lab validation)** | API responses recorded in `/tmp/axiom-lab/audit_result.json` |
| A6 | `/tutor/profile`: weekly availability including overnight `22:00` → `02:00` and day off `2026-12-25` | **PASS (backend logic) / LAB BUG** (`gw.ts` line 45 sends string arrays as Postgres `text[]` instead of `jsonb`, causing 500 in lab only — see Bug #4) | `a6-tutor-en-desktop-profile.png`, `a6-tutor-ar-phone-profile.png` |
| A7 | `/tutor/students`: only taught students (`Salma`, NOT `Omar`); first name only; no phone/email/price anywhere | **PASS** (raw `[Dashboard]` marker visible on student detail — see Bug #1) | `a7-tutor-en-desktop-students.png`, `a7-tutor-en-desktop-student-detail.png` |
| A8 | `?open=<threadId>` alert link opens `/tutor/questions?open=…` | **PASS** | `a8-tutor-en-desktop-open-link.png` |
| B1 | Student view (Home, Sessions, Materials): NO `[Dashboard]` marker anywhere | **PASS** (`hasDashboardMarker = false` on all 3 pages) | `b1-student-en-home.png`, `b1-student-en-sessions.png` |
| B2 | Student view: `tutor-test.pdf` under "From Axiom" | **NOT FULL** (lab student library showed `0 COURSES` because seeded subject had no exam/file load path matching empty tour state) | `b2-student-en-materials.png` |
| C1 | Admin `/admin/sessions?open=<nightSession>`: tutor picker shows Free/Busy/Not set; overnight slot `22:00–02:00` gives `free` for Mon 23:30 Cairo & Tue 00:30 Cairo, `busy` for Tue 03:00 & day off Fri 23:30 | **PASS** | `c1-admin-en-sessions-night.png` + API check |
| D | Lab only: "Report a problem" (`student_absent`, `connection`, `other`) records fake WhatsApp `admin_alert` in `out.jsonl` and does NOT change session status | **PASS** (all 3 alerts logged to `201000000001`; session stayed `scheduled` / `confirmed`) | `/tmp/axiom-lab/out.jsonl` |
| Cross | Console errors (0), horizontal scroll on 390px phone (0), unlabelled buttons on tutor/student (0), other-brand / `AED` text (0) | **PASS** (`admin` page had 8 unlabelled icon buttons and 2 `404`s to `session-coordination` from lab timing) | `/tmp/axiom-lab/audit_result.json` |
| AuthZ | Another tutor (`Nour Test`) calling `save_notes` / `report_problem` on `Karim Test`'s session | **PASS** (`404 not_found` on both) | `/tmp/axiom-lab/audit_result.json` |

## Privacy check (explicit field audit)

All responses from `POST /functions/v1/tutor` were inspected directly in the lab with a student who had a surname (`Hassan`), phone (`201012345678`), email (`salma.private@local.test`), payment amount (`350` / `400 EGP`), payment URL (`https://pay.example.com/secret`), and payment proof ID (`secret-proof-123`):

- **`list` session keys:** `id`, `code`, `state`, `student`, `subject`, `course_code`, `at`, `duration`, `note`, `revision`, `respond_by`, `by_student`, `can_suggest`, `join_url`, `notes`, `has_notes`, `files`
- **`list` / `students` file keys:** `id`, `name`, `size`, `attached`, `from_tutor`
- **`students` row keys:** `id`, `name`, `subjects`, `session_count`, `last_at`, `chat_thread_id`, `sessions`
- **`students` session keys:** `id`, `code`, `subject`, `at`, `duration`, `notes`, `files`
- **`get_availability` keys:** `timezone`, `weekly`, `days_off`
- **`save_notes` keys:** `ok`, `notes`, `has_notes`
- **Leak checks:**
  - Student surname (`Hassan`): **FALSE** (not present)
  - Untaught student (`Omar`): **FALSE** (not present)
  - Phone (`201012345678`): **FALSE** (not present)
  - Email (`salma.private@local.test`): **FALSE** (not present)
  - Price / payment URL / proof (`350`, `400`, `pay.example.com`, `secret-proof-123`): **FALSE** (note: initial naive substring check flagged `400` inside our seeded UUID `b0000000-0000-4000-8000-…`; exact value check confirmed zero leak)

## Bugs found (ranked by severity)

### 1. Medium — Raw `[Dashboard]` marker shown on tutor student-detail page
- **File:** `src/portal/tutor/Students.tsx` (lines displaying `x.notes`)
- **What happens:** Commit `140eb3e` hid the internal `[Dashboard]` marker from student views (`src/portal/notes.ts`), but `/tutor/students/<id>` still renders raw `x.notes` including `[Dashboard]`.
- **Suggested fix:** Pass `x.notes` through the same `cleanNotes()` helper from `src/portal/notes.ts` in `src/portal/tutor/Students.tsx`.

### 2. Medium — `hardFilter` corrupts WhatsApp note timestamps (`[[removed]:00]`)
- **File:** `supabase/functions/_shared/relay.ts` / `supabase/functions/tutor/index.ts` (`clean()`)
- **What happens:** A WhatsApp note stored as `[2026-12-17 18:00] Covered Chapter 1 on WhatsApp` is rendered to the tutor as `[[removed]:00] Covered Chapter 1 on WhatsApp` because `hardFilter` treats `2026-12-17 18` as a phone-like digit sequence.
- **Suggested fix:** Preserve leading `[YYYY-MM-DD HH:MM]` timestamp prefixes before running `hardFilter` on the note body (or strip the bracketed timestamp prefix before display).

### 3. Low — Duplicate `Materials (1)` heading on `/tutor/sessions/<id>`
- **File:** `src/portal/tutor/SessionPage.tsx` and `src/portal/tutor/SessionItem.tsx`
- **What happens:** `SessionItem` already renders the `Materials (1)` list, and `SessionPage` renders a second card titled `Materials (1)` right below it just to hold the `Upload file` button.
- **Suggested fix:** Move the `Upload file` button and hint into the single Materials section inside `SessionItem` (when `standalone` is true) or hide `SessionItem`'s Materials block on `SessionPage`.

### 4. Low — Lab gateway `gw.ts` rejects `jsonb` string arrays (breaks `save_availability` in lab only)
- **File:** `supabase/tests/lab/gw.ts` (line 45)
- **What happens:** `val()` leaves string arrays as JS arrays (`text[]` in `pg`), so upserting `tutor_availability.days_off` (`jsonb`) fails with `invalid input syntax for type json` in the local lab. Live Postgres table `tutor_availability` exists and works normally.
- **Suggested fix:** Stringify arrays with `JSON.stringify(x)` when targeting `jsonb` columns (e.g. `tutor_availability.days_off`), rather than passing them as Postgres `text[]`.

### 5. Low — Minor Arabic `h1` top clipping on phone & low-contrast `from you` / `منك` tag
- **File:** `src/portal/tutor/tutor.css` / `src/portal/axiom.css`
- **What happens:** On 390px Arabic (`a3-tutor-ar-phone-schedule-list.png`), the `حصصي` heading is slightly clipped at the bottom/top due to tight line-height, and `.tag-tutor` uses dark text on a dark chip background (low contrast in both EN and AR).
- **Suggested fix:** Give `.tutor .page-head h1` `line-height: 1.4` for Arabic, and set explicit light/lime text + readable border on `.crm.tutor .tag-tutor`.

## Re-test results after fixes (2026-12-20)

Fixed items #1–#4 (`src/portal/tutor/Students.tsx`, `supabase/functions/_shared/session-notes.ts`, `supabase/functions/tutor/index.ts`, `src/portal/tutor/SessionItem.tsx`, `src/portal/tutor/SessionPage.tsx`, `supabase/tests/lab/gw.ts`, plus Deno test in `supabase/tests/tutor_dashboard_test.ts`):

| Check | Result | Evidence |
|---|---|---|
| `/tutor/students/<id>` hides `[Dashboard]` via `showNotes()` | **PASS** (`hasDashboardMarker = false`) | `retest-student-detail-en.png` |
| WhatsApp note `[2026-12-17 18:00]` kept intact while phone/email/link filtered | **PASS** (`hasTimestamp = true`, `hasRemovedCorrupt = false`, `tutor_dashboard` 9/9) | `retest-session-en.png`, `retest-student-detail-en.png` |
| Single `Materials (n)` heading on `/tutor/sessions/<id>` | **PASS** (`materialsHeadingCount = 1`, Upload button inline) | `retest-session-en.png` |
| Profile UI save & reload overnight `22:00–02:00` + day off `2026-12-25` (EN & AR) | **PASS** (`Availability saved.`, persisted after full reload) | `retest-profile-en.png`, `retest-profile-ar.png` |
| Student `/dashboard/materials` → `From Axiom 1` shows `tutor-test.pdf` | **PASS** (`hasTab = true`, `hasPdf = true`) | `retest-student-from-axiom.png` |
| Admin `2 × 404` to `session-coordination` | **PASS / Lab-only** (0 failed requests on `retest.ts` with coordinated request `a0000000-…-0001`) | `retest_result.json` |
| Admin 8 "unlabelled" buttons | **PASS / False positive** (all buttons were inside closed `<Fold>` sections where `innerText` returns empty; their text labels are `Confirm this time`, `Requested`, `Completed`, `Ended – needs review`, `Cancelled`, `No-show`, `Delete`, `Save`) | `retest_result.json` |
| Build, lint, Deno, SQL RLS, brand-guard | **PASS** (`brand-guard: clean`, `tsc -b` + `vite build`, ESLint clean, `tutor_dashboard` 9/9, `rls ok`) | CLI output |

