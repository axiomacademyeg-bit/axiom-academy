# Full tutor dashboard: build plan
_Written 2026-12-20. Status: phases 1–4 live (2026-12-20); phases 5–6 waiting for owner answers. Update the status here as phases ship._

Goal: a tutor runs all their work with the academy from `/tutor`, without needing WhatsApp except for alerts.

## What exists today
One page (`src/portal/tutor/TutorApp.tsx`, 259 lines) with four tabs: needs your reply, upcoming, past, questions.
- Accept, suggest another time, or give back a request; ask the admin to change a confirmed session; join Zoom; download materials; answer student questions (`SupportChat`).
- Sign-in by one-time WhatsApp link. Arabic and English.
- All data comes from the `tutor` Edge Function (`supabase/functions/tutor/index.ts`): `enter`, `list`, `file`, `respond`, `request_change`, `link`.

## Rules that must not break
1. **Tutors have no direct table or storage access** (migration 084). Every new read or write is an action in the `tutor` function, which checks that the caller is a tutor and that the session or student is theirs. Never add an RLS policy or grant that opens `sessions`, `profiles`, `files` or payments to tutors.
2. **A tutor never sees** the student's surname, phone, email, price, payment or receipts. Return named fields only, never a whole row. Text a student wrote goes through `hardFilter`.
3. **A student never sees** the tutor's name, contact details or pay.
4. **The admin approves every session.** Nothing a tutor does confirms one, creates a Zoom link or moves a confirmed time.
5. Time changes use the existing engine (`coordinate_session`, `claimTutorSlot`). Don't write a second one.
6. Live sessions only: no assignments. Cairo time by default, shown in the tutor's own timezone.
7. All text in `src/portal/tutor/strings.ts`, Arabic and English. Phone width first. Keep the existing dark Axiom look; add no UI library.

## Running phases 1 to 4 (approved by the owner, 2026-12-20)
Work through phases 1, 2, 3 and 4 in order without waiting for the owner between them.
- **Finish a phase before starting the next:** build it, pass "Checks for every phase", deploy, check it live with the test accounts, commit and push, then update the status line above and AGENTS.md. One commit or more per phase, so any phase can be undone alone.
- If a check fails, fix the cause. Never skip, weaken or delete a test, the brand guard or a permission to get past it. If it still fails after three real attempts, leave that phase undeployed, write down what you found and stop.
- Make ordinary design choices yourself and note them. Migrations here only add things: no dropping or rewriting of existing tables, columns or data.
- **Stop and ask first** before: messaging any real tutor or student, changing or deleting real data, spending money, changing keys or account settings, turning the AI replies on, or anything that breaks "Rules that must not break".
- Stop after phase 4. Give the owner one short report in Egyptian Arabic: what was built, what to try with links, what wasn't tested. Phases 5 and 6 wait.

## Phase 1: structure and daily work
- Pages with real addresses and a side menu (bottom bar on phones): Home, Schedule, Students, Questions, Profile. Existing links `/tutor`, `/tutor/enter#…` and `?open=` must keep working, and an alert must still open the waiting question.
- **Home:** next session with countdown and Join, what needs a reply, unread questions, sessions still missing notes.
- **Schedule:** week and list views; the existing request cards and actions, unchanged in behaviour.
- **Session page:** what the student asked for, materials, state, actions, notes.
- Split `TutorApp.tsx` into one file per page.

Done when: every action that works today still works, at 390 px and on desktop, in both languages.

## Phase 2: notes and files
- After a session the tutor writes notes: what was covered, what to practise, what's next. They save to `sessions.notes`, which the student already sees. Read `_shared/session-notes.ts` first: WhatsApp notes already exist, so one must not overwrite or duplicate the other.
- Upload files for a session or a student's subject (PDF, images, Office; 20 MB), stored like admin uploads (`materials` function, `from_tutor = true`) so they appear under "From Axiom". Check that the tutor has that student.
- Notes and file names pass the same contact-detail filter before a student sees them.

## Phase 3: availability
- Weekly free hours plus days off, in a new table (RLS on, no client access).
- The admin sees it when choosing a tutor: free, busy or not set. It is a hint, never a block. Students don't see it.

## Phase 4: students
- One page per student the tutor has actually taught: first name, subjects, past sessions, notes, materials, link to the chat.
- A "problem with this session" button (student absent, connection, other) that alerts the admin. It changes no session by itself.

## Phase 5: earnings (blocked: needs the owner)
- Finished sessions, hours and amount per month; paid or pending. The admin sets the rate and marks payment; the tutor only reads.
- `tutor_payouts` is tied to the old assignments, so sessions need their own table.
- **Don't start or guess** until the owner answers the questions below.

## Phase 6: profile
- Photo, subjects, timezone, language. Name changes go to the admin. Phone and login stay admin-only.

## Questions for the owner
1. How much is a tutor paid: fixed per hour, or different per tutor or group size?
2. When are they paid, and how (Vodafone Cash, InstaPay)?
3. Is answering questions between sessions paid?
4. If a student doesn't show up or cancels late, is the tutor paid?

## Checks for every phase
- New tests beside `tutor_dashboard_test.ts`, including one that another tutor gets `not_found` and one that no price, phone, email or surname is in any response. `test-sql.sh rls` must pass.
- `npm run build`, ESLint on changed files, `scripts/ops/test-functions.sh`, `scripts/ops/test-sql.sh`: nothing new failing beyond the list in AGENTS.md.
- Try it in the local copy (`supabase/tests/lab/up.sh`) as the tutor **and** as the student.
- Deploy in this order: migration, functions, site. Then tell the owner what to try, using the test accounts only.
