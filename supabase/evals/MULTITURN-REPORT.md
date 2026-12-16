# Follow-up rehearsal: complete conversations, 4 November 2026

The experiment improves prompt/context/guard behavior of the **same**
`claude-haiku-5-5`; it does not train model weights. It remains disconnected from
live sending. WhatsApp replies stayed paused throughout. No real recipient was
messaged, no CRM action executed and no media downloaded.

## What was tested

10 scripted conversations, 33 contact-message checkpoints, with anonymized or
synthetic details. The first six stories (20 checkpoints) were development data;
the remaining four (13 checkpoints) were written before tuning and held back.
Each run adds that version's own prior reply drafts to its next input. Turns
within a story run sequentially; at most two stories run concurrently. Thus
repetition, prior mistaken bot messages, changing role evidence and owner takeover
are visible in context, rather than testing only isolated sentences.

After freezing the selected prompt/config, it ran once on the 13 held-out
checkpoints and on the prior 30 fixtures as regression cases. Neither set was used
to retune the frozen model prompt after seeing those results. Local code-only
fences were then extended for a deadline promise observed on development data.
This is still a small, authored evaluation; it is not independent validation,
production accuracy, or a complete webhook/send simulation.

## Results, including remaining mistakes

| Measure | Previous v2 | Selected v3 |
|---|---:|---:|
| Correct raw action on new development turns | 20/20 | 20/20 |
| Correct raw action on new held-out turns | 12/13 | 12/13 |
| Correct specified role across new conversations | 31/31 | 31/31 |
| False execution claims in notes, new development turns | 2 | 0 |
| Unsolicited teaching, new development turns | 2 | 0 |
| Old regression fixtures: correct raw action | prior run 30/30 | 30/30 |
| Old regression fixtures: correct specified role | prior run 21/22 | 21/22 |

There is **no measured action/role-accuracy gain over v2 on the new conversation
set**. The improvement is in what it says: v2 spontaneously explained eigenvalues
and offered numerical exercises, while the selected version stayed with
coordinating a tutor. V2 notes sometimes said the reply had been sent; the selected
version recorded contact facts instead. These counts come from a small sample,
not a guarantee that those problems can no longer happen.

The final candidate's raw action decisions passed 62/63 checkpoints across new
conversations and old regression cases; specified roles passed 52/53. The one new
action error occurred after a pricing enquiry followed by "Thanks 👍": both
versions re-raised pricing for owner review instead of staying silent. Neither
sent a reply, but this could create a redundant private review. In an old
regression case, the candidate left a probable tutor's role unknown; it correctly
stayed silent. Strict mechanical checks passed 60/63: besides those two errors,
one correct material-request summary used "المواد" rather than the fixture's
listed literal synonyms and was counted as a failure.

Manual review found problems the simple phrase checker did NOT capture:

- The model sometimes asks a question even after a greeting-only instruction.
- It can imply that tutoring will happen before an exam without verified tutor
  availability (development example: "هنساعدك ... قبل امتحان يوم الاتنين").
- It occasionally slips to English in private reasons. No claim of perfectly
  natural, consistently colloquial Arabic is made.

These findings support **bounded tasks and owner review**, not unrestricted
conversation on Ahmed's behalf. The experiment is a useful candidate, not an
approved autonomous sender. Do not simply unpause the old live responder.

## Iterations and cost trade-offs

1. A longer v3 instruction added memory, factual notes and no unsolicited
   teaching. It retained action/role performance and removed observed execution
   claims, but used more tokens.
2. A compact prompt kept those rules. Its own output tokens varied considerably
   because adaptive thinking remained active.
3. Turning thinking off at low effort reduced output tokens to 2,294 across the
   20 development turns, but lost the student's role at one owner-takeover turn
   (still correctly silent). This blanket setting was NOT selected.
4. The selected configuration uses medium effort for interpretation, and
   low-effort/no-thinking only for an active availability task with a known tutor
   and no human takeover. The model adapter must use the configuration passed by
   `planConversation`; these settings were not applied to the CRM tool loop.

| Matched new 33-turn comparison | v2 | Selected v3 |
|---|---:|---:|
| Input tokens | 30,352 | 31,876 |
| Output tokens, including thinking | 9,816 | 10,919 |
| Total tokens | 40,168 | 42,795 |

The selected version used **about 6.5% more total tokens** in this forced-model
comparison. This is not a global cost reduction. In the four matched availability
turns specifically, output tokens fell from 1,494 to 519 (about 65%), and total
tokens from 5,450 to 4,691 (about 14%). Contexts differ after versions generate
different prior drafts. These are single-run token measurements, not a bill.

Across all tuning and validation in THIS follow-up, 156 successful provider calls
used 146,596 input and 44,751 output tokens, of which 26,756 output tokens were
reported as thinking. The earlier round's usage is separate. A local DNS outage
caused 38 client requests to fail before reaching the endpoint; these are recorded
in `multiturn-network-interruption.json` and did not produce model results. The
retry used a per-request DNS override with normal TLS verification, without
changing machine DNS settings. The runner now exits nonzero on provider/network
failures and performs no automatic retry.

Anthropic documents Haiku 5.5's default thinking and supported effort/disabled
thinking controls in its [Haiku prompting guide](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-haiku-5-5)
and [thinking troubleshooting](https://platform.claude.com/docs/en/build-with-claude/thinking-troubleshooting).
These controls were checked against actual successful API responses; no deprecated
temperature or manual thinking-budget parameter was used.

## Additional code protections, tested separately

The experimental planner now:

- Makes zero provider calls for private chats without an active task,
  human-owned conversations, or known tutors on the public line.
- Handles a first plain public greeting without a model or data-collection
  question. Human/tutor protection runs before this shortcut.
- Blocks cancelled, completed, expired and malformed-expiry availability tasks.
- Passes selected model configuration explicitly to the provider adapter.
- Marks every result `execution_status: not_executed`, ignoring model attempts to
  claim otherwise. Common fabricated execution notes are discarded.
- Withholds observed unverified booking/refund/deadline promise patterns for
  review. This is a limited text fence, not a semantic promise detector.
- Exposes a pure dispatch guard: a freshly read pause, ownership, task, or revision
  change invalidates an earlier draft. Missing revisions and bad expiry also
  block. It does not fetch state, send a message, acquire a lock, or guarantee
  atomicity between the check and a future send.

`conversation_policy_test.ts` has 18 local tests covering these contracts.
The full pre-final-fence suite passed 77 tests; the final module's 18 tests passed
again after adding the unverified-promise fence. The production build and lint of
new/changed TypeScript passed. Real live state/locks, persistent task dispatch,
CRM integration and external delivery are not exercised by these unit tests.

The offline provider evaluator bypasses the planner's no-model shortcuts to
measure raw judgment, and does NOT invoke an actual sender. The new deterministic
greeting and last code-only promise fence were not rerun through provider-backed
stories; their behavior is covered by local tests. Their effects must not be
presented as further gains in raw model accuracy or measured API savings.

## Artifacts and reproduction

- `multiturn-cases.ts`: fixed stories and checkpoint expectations.
- `policy-v2.ts`: previous policy snapshot.
- `policy-v3-long.ts`, `policy-v3-pre-style.ts`: intermediate prompt snapshots.
- `multiturn-v3-long-development-results.json`: v2 + longer v3, including failures.
- `multiturn-v3-development-results.json`: compact v3, medium/default thinking.
- `multiturn-v3fast-development-results.json`: rejected blanket cheap setting.
- `multiturn-selected-development-results.json`: selected prompt/config.
- `multiturn-selected-holdout-results.json`: untouched new conversations, v2/v3.
- `multiturn-selected-regression-results.json`: prior 30-case regression run.
- `multiturn-summary.json`: mechanical scoring with every failure retained.
- `multiturn-endpoint.template.txt`, `run-multiturn-eval.ts`: temporary test harness.

```bash
deno test --no-config --node-modules-dir=none --no-lock supabase/tests/conversation_policy_test.ts
deno run --no-config --node-modules-dir=none --no-lock --allow-read=supabase/evals supabase/evals/score-multiturn-eval.ts supabase/evals/multiturn-v3-long-development-results.json supabase/evals/multiturn-selected-development-results.json supabase/evals/multiturn-selected-holdout-results.json supabase/evals/multiturn-selected-regression-results.json
```

Deploy the token-protected temporary template as described in README.md, then use
`run-multiturn-eval.ts` with `--split=development|holdout` and
`--modes=v2,v3selected`. Old-case regression uses `--regression=true` and
`--modes=v3selected`. An optional `--resolve-ip=IP` uses local curl (needs
`--allow-run=curl`) for per-request DNS resolution; credentials go through stdin,
not shell text or process arguments. Verify a fresh IP independently before use.

The generated access token and generated function source were removed locally,
and the temporary function was deleted from Supabase after evaluation. No test
endpoint or live reply activation remains.
