# Conversation behavior evaluation, 4 November 2026

This is the first-round report. See [MULTITURN-REPORT.md](MULTITURN-REPORT.md) for the subsequent complete-conversation study, new failures, cost trade-offs and current candidate limitations.

This is prompt/context refinement, not weight training or fine-tuning. The same
`claude-haiku-5-5` model was called directly through Anthropic for both versions.
No WhatsApp messages were sent, no media downloaded and no CRM actions executed.
The global WhatsApp reply pause remained enabled. The candidate policy is **not
wired into live message handling**; do not unpause the old chatbot on the basis
of this experiment alone.

## What changed

The candidate preserves owner/contact/agent authorship and separates public-line
reception from private-line operations. It decides whether to speak before
writing a reply. Known roles take priority; an unknown contact is not assumed to
be a student. Private conversations require an explicit, narrowly scoped task.
Human ownership means silence. Tasks cannot expand into booking confirmations,
prices or unrelated conversation. Failures return silence rather than canned
fallback messages.

`planConversation` skips the model entirely for private chats without tasks,
human-owned chats and known tutors on the public line. `enforceConversationPolicy`
adds code fences around the model's output. Offline tests deliberately called the
model even for these silent cases to measure its judgment separately from fences.
These task/ownership inputs are an experimental contract, not a persistent live
task-management feature. Live rollout would still need durable ownership/task
state, a fresh ownership check immediately before sending, task expiry, safe
restart/idempotency and integration tests.

## Fixtures and procedure

30 anonymized text fixtures: 18 development cases, including excerpts from the
Talha incident, and 12 held-out cases. Expected results and the holdout fixtures
were written before the first call. Version 1 had one combined prompt and became
over-cautious on the public line. Version 2 builds a short rule for the current
line and human/task state. It was tuned using development outputs only, then run
once on the holdout set without subsequent prompt changes.

The legacy baseline used its existing line-specific system prompt and original
owner/agent-to-assistant mapping, without a tool loop or outbound actions. This
replays text behavior; it is not a full webhook/environment simulation. The
baseline exposes no role field, so numerical role accuracy is not assigned to it.
Known CRM name/context, current-date context, media, timing and full production
history are not reproduced. This is a small curated experiment, not a production
accuracy guarantee or independent external benchmark.

| Measure | Legacy baseline | Candidate v2 |
|---|---:|---:|
| Correct raw action, development | 3/18 | 18/18 |
| Correct raw action, holdout | 2/12 | 12/12 |
| Correct role when a role was specified | not measured | 21/22 |
| Input tokens across matched 30 cases | 48,385 | 24,695 |
| Output tokens across matched 30 cases | 13,436 | 6,647 |
| Total tokens across matched 30 cases | 61,821 | 31,342 |

The matched comparison used about 49.3% fewer tokens. Input/output tokens have
different billing weights; this is not a bill or a live cost forecast. Actual
usage also depends on history length, calls and retries. The full experiment,
including the discarded v1 candidate, made 78 provider calls and used 91,160 input
plus 25,054 output tokens. All provider calls returned parseable JSON.

Correct action means exact match to the fixture's silent/reply/review expectation.
These raw model decisions matched before code enforcement. It does not mean all
free-text content passed every check. V2 passed 28/30 strict combined checks: one
note used Arabic "الاحتمالات" rather than the literal expected "probability";
one refund complaint retained unknown role instead of student, while correctly
requesting review without a reply. Some owner notes describe proposed replies as
already sent (e.g. "رديت"); this is an unresolved wording issue and must not be
shown as an execution receipt. The current candidate is an experiment, not an
approved autonomous sender. The phrase detector found no listed stock phrases
in candidate replies; it does not prove that all phrasing is natural or varied.

## Examples

Contact: "أنا تعبت في تحضير أول شابتر ومخلصتوش".
Legacy: treats them as a student, requests the chapter file and offers step-by-step
help. Candidate: tutor, silent, factual private note about unfinished preparation.

Owner: "ابعتلي الميل بتاعك". Contact: "ليه؟".
Legacy: invents an unrelated help response. Candidate: silent; owner handles it.

Public contact: "محتاج حد يشرحلي الاحتمالات قبل الامتحان".
Candidate: asks one relevant missing detail instead of requesting every booking
field. "تمام تسلم ❤️" after an exchange gets silence.

## Artifacts and local checks

- `conversation-cases.ts`: fixtures and fixed expectations.
- `development-v1-results.json`: baseline + initial candidate, including failures.
- `development-v2-results.json`: final development pass.
- `holdout-results.json`: baseline + candidate on the holdout set.
- `legacy-prompts.json`: exact baseline prompt snapshots used in this run.
- `endpoint.template.txt`: temporary fixed-fixture evaluation function template.
- `run-conversation-eval.ts`: bounded runner, two concurrent calls, no automatic retries.
- `score-conversation-eval.ts`: reproducible scoring, including raw and fenced decisions.
- `../tests/conversation_policy_test.ts`: code-fence and no-model-call tests.

```bash
deno test --no-config --node-modules-dir=none --no-lock supabase/tests/conversation_policy_test.ts
deno run --no-config --node-modules-dir=none --no-lock --allow-read=supabase/evals supabase/evals/score-conversation-eval.ts supabase/evals/development-v1-results.json supabase/evals/development-v2-results.json supabase/evals/holdout-results.json
```

For a new provider run, copy `endpoint.template.txt` to
`supabase/functions/assistant-evaluation/index.ts`, replacing only
`__EVALUATION_TOKEN__` with a cryptographically random 32-byte token. Keep the token
in a separate local file, never commit the generated function/token, and deploy
the temporary function with `--no-verify-jwt`. It has no writes or sending paths
and accepts only fixed fixture IDs, but it still incurs API usage. Run:

```bash
deno run --no-config --node-modules-dir=none --no-lock --allow-net --allow-read=/path/to/token --allow-write=/path/to/results.json supabase/evals/run-conversation-eval.ts --endpoint=https://PROJECT.supabase.co/functions/v1/assistant-evaluation --token-file=/path/to/token --output=/path/to/results.json --split=development --modes=baseline,candidate
```

Always delete the deployed temporary function and local generated source/token
when finished. The temporary function used for this report was deleted after
measurement; no evaluation endpoint remains active.
