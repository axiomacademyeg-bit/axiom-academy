# Payment choices and tutor time picker — local review, 2026-12-20

## Audit before edits
The inherited uncommitted Part A added four-choice UI and most backend paths, but SQL 094 did not implement its advertised confirmation guard. Stop only recorded a choice; portal clicks could consume a trial before Zoom; the timer used the booked time; zero-value payment verification/mark-paid still bypassed Free's reason. Owed list, tutor setting editor, student trial UI and regression tests were missing. Part B was absent.

Initial checks: `npx tsc --noEmit` returned no errors (the solution config has references; the full project check is `tsc -b`). Changed-file ESLint identified unused imports/variables and existing loose payload types, now fixed. Initial SQL: 14 passed, `whatsapp_conversions` failed `claim failed` (documented baseline). Initial function failures included new approval/coordination/lifecycle fixture failures as well as the documented baseline failures.

## Part A behavior and decisions
- No implicit trial override: spec says first session only. Completed prior sessions or another non-cancelled trial make a student ineligible.
- Actual Zoom start is authoritative. No participant/meeting event means no consumed trial and no trial timer.
- Stop is honored at actual-start +20 minutes. The Zoom end is retried when the provider fails; payment remains uncharged. Continue unpaid is an operational pause instruction, not a Zoom host-side lock. No answer alerts admin; it does not auto-charge or auto-cancel.
- Owed balances stay visible through receipt submission/rejection until payment is confirmed. Tutors cannot read the settings table or raw session rows; their endpoint returns an explicit allowlist.
- Existing confirmed legacy rows remain editable; the new gate applies when entering confirmation or claiming finalization.

## Verification
Focused function runs (actual output before the final additional shortcut assertions):
```
admin_approval_gate: ok | 9 passed | 0 failed
payment_choices: ok | 6 passed | 0 failed
recording_notifications: ok | 5 passed | 0 failed
session_coordination: ok | 18 passed | 0 failed
session_lifecycle_sla: ok | 12 passed | 0 failed
```
SQL after fixture updates: `payment_choices ok`, `rls ok`; approval, coordination, lifecycle, visible agreement, EGP payments and other suites passed. The existing `whatsapp_conversions` failure remains (`claim failed`). Full logs are kept locally under `/tmp/axiom-a-*`; final counts are appended below.

`npm run build` passed (TypeScript, Vite, prerender). `deno check` passed for admin-assistant, session-coordination, session-reminders, whatsapp-webhook, zoom-webhook and tutor. `brand-guard: clean` (existing soft legacy wording warnings remain).

## Not proven
No live migration, deployment, push, real WhatsApp delivery, real Zoom pause/end/resume, or real receipt upload. UI changes have compilation checks, not a real account browser walkthrough. Provider delivery can still fail; operational pause does not physically prevent participants from talking. Native apps require a later bundled release. No earnings or automatic refunds implemented.

Final Part A focused output:
```
admin_approval_gate: ok | 9 passed | 0 failed
buttons: ok | 43 passed | 0 failed
payment_choices: ok | 8 passed | 0 failed
session_lifecycle_sla: ok | 12 passed | 0 failed
rls ok
payment_choices ok
```
Full function run returned only documented baseline failing suites: academy_routing, admin_alerts, assignment_lifecycle, assignment_tree (missing deleted import), crm_assistant, disruption_fixes, outbound_review, worker. No new failing suite remains. Changed-file ESLint and `git diff --check` passed. No account or live database changes were made.

## Part B review (2026-12-20, continued by Claude)
The inherited Part B was uncommitted. It was wired (handlePress → picker) but two tests were broken: a missing `}` in `tutor_time_picker_test.ts` and a stale template-name expectation in `session_tutor_test.ts`. Both fixed.
Results: `tutor_time_picker` 7/7, `buttons` 42/42, `session_tutor` 12/12, `payment_choices` 8/8, `session_messaging` 10/10, `session_coordination` 18/18; `deno check` ok for whatsapp-webhook, session-coordination, admin-assistant, session-reminders; `tsc` clean; `brand-guard: clean`. SQL: all ok except pre-existing `whatsapp_conversions`. Full function suite: the same 8 suites fail on baseline 66bde69 and on this tree.
