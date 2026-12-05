# 878 - One factory for the OpenRouter client and the chat model

**Branch:** `refactor/878-subagent-model-factory`
**Issue:** #878
**Date:** 2026-12-05

## What is duplicated

Six subagents each carry the same three pieces - a module-scope `let openrouterClient`, the lazy
`openrouter()` builder, and `const chatModel = () => openrouter().chat(MODEL_ID)`:

`agent/subagents/{orchestrator,product-owner,release-manager,reviewer-code,reviewer-security,sprint-reporter}/agent.ts`

**It is seven, not six.** `agent/chat-model.ts` holds the SAME lazy-client block for the root chat agent - the
identical `#373` reasoning is copied into its docblock verbatim. The factory is therefore a consolidation across
`chat-model.ts` and the six subagents, not a new module beside them.

## Two differences the issue did not record, both load-bearing

1. **Two roles hardcode their model id.** Four subagents resolve
   `process.env.MODEL_NAME || DEFAULT_MODEL_ID`, but `reviewer-code` and `reviewer-security` use
   `process.env.MODEL_NAME || "~deepseek/deepseek-pro-latest"` - a literal, not `DEFAULT_MODEL_ID`. Whatever the
   factory looks like, it must take the **already-resolved id** rather than assume one, and the reviewers' literal
   has to survive. Whether that divergence is deliberate (a cheaper/stronger reviewer) is a question for the
   reviewer, not something to quietly normalise - normalizing it would silently change two roles' model.
2. **Two env names are in play.** The subagents read `MODEL_NAME`; the root agent's resolver reads `EVE_CHAT_MODEL`.
   The factory must not collapse them as a side effect of DRY. Either preserve both or settle the name in its own
   change with the operator-facing docs updated.

## Constraints that decide the shape

- **The client must stay lazy.** The `#373` docblock explains why: ESM hoists imports, so the runner's `initEnv()`
  runs after this module is evaluated, and a client built at module scope captures an EMPTY key while the log
  truthfully reports it present. A factory that builds eagerly reintroduces a bug that fails only in production.
- **`defineAgent` requires an exact model branch.** `agent/agent.ts` carries a comment from an earlier change: the
  model is expressed as two COMPLETE definitions because a spread-built object widens `model` to the union of both
  branches and then matches neither. A factory returning a union-typed model will fail to type-check at the call
  site, and the fix is the same shape as before, not a cast.
- **The cost gate is per role.** The governed branch carries `createCostGate` with that role's `category`. The
  factory takes the gate (or its category) as a parameter; it must not assume one, and it must not merge categories
  as a convenience.
- **Do NOT impose the mock fallback.** `chat-model.ts`'s builder falls back to `mockModel` when
  `OPENROUTER_API_KEY` is unset. The subagents deliberately do not - they always call OpenRouter. A factory that
  inherits the mock would change six roles' behaviour in every environment without a key, which is a behaviour
  change smuggled into a refactor. If the fallback should apply to them, that is its own decision.
- **`chat-model.ts` exports a resolved pair**, `resolveChatModelWithId`, precisely so the id reported to cost
  governance cannot differ from the model called. The factory must keep that property available for the root agent.

## Tasks

- **T1 (RED)** - extend `tests/subagent-model-source.test.ts`: assert every subagent resolves its client and model
  through one shared factory, and assert the **per-role resolved model id** (four at `DEFAULT_MODEL_ID`, two at the
  reviewer literal) so the refactor cannot silently change what a role calls. Fails today: the duplication is the
  subject, and there is no seam to assert against.
- **T2 (GREEN)** - add the factory (client + chat model, lazily built, taking the resolved id and the gate), and
  point the six subagents at it. No behaviour change: the ids, the gate categories and the absence of a mock
  fallback all stay exactly as they are.
- **T3 (RED then GREEN)** - bring `agent/chat-model.ts` onto the same client builder, keeping its mock fallback and
  its `resolveChatModelWithId` contract. The RED is an assertion that the client construction exists once; it must
  fail while `chat-model.ts` still holds its own copy.
- **T4** - ratchet `coverage-baseline.json` if the factory moves the floor, and update `agent/README.md` if it
  documents the subagent model source.
- **T5** - a note in the PR recording what was deliberately NOT changed: the reviewers' literal, the `MODEL_NAME`
  vs `EVE_CHAT_MODEL` split, and the mock-fallback asymmetry.

## Risks

- **The failure mode this refactor can introduce is runtime-only.** A role whose id or category changes still
  type-checks and still passes every unit test that does not assert the id - it fails in one role, under provider
  conditions that look like an outage. T1's per-role id assertions are the guard against exactly that, which is why
  they are the RED rather than a source-shape assertion.
- `defineAgent`'s exact-branch requirement means the factory's return type must stay narrow enough to match one
  branch; expect the two-complete-definitions idiom to survive inside the subagents.

## Verification

- `npx vitest run tests/subagent-model-source.test.ts` and the full suite.
- `npx tsc --noEmit`.
- The coverage ratchet **with the Postgres suites running** (AGENTS.md, Coverage #391) - without the six
  `DF_*_TEST_DATABASE_URL` variables it reports a ~5pp drop that is a measurement artefact.
- A local Dark Factory run is the honest end-to-end check that six roles still reach OpenRouter, but it is
  expensive; the per-role id assertions in T1 are what a PR reviewer will actually lean on.

## Scope confirmed complete: these seven are every client construction

A `createOpenAI(` grep across `agent/`, `scripts/`, `app/` and `evals/` returns exactly seven sites - `chat-model.ts`
and the six subagents - and nothing else builds a client. Checked specifically because the requirement is that this
works for **ALL** the agents we have, not just the six:

- The Dark Factory's own agents (**architect**, **developer**) and the runner do not construct clients at all:
  `scripts/dark-factory-runner.ts:22` imports `resolveChatModelWithId` **from `agent/chat-model`** and calls it at
  `:562`. So **consolidating `chat-model.ts` is what brings the runner and its agents onto the shared factory** -
  T3 is on the critical path for "all agents", not a tidiness extra.
- `code-author-provider.ts` and `llm-gateway.ts` mention OpenRouter but build nothing, so they need no change.

### The two env names are deliberate, and the constant already exists

`agent/model-config.ts:24-25` already exports both:

```ts
export const CHAT_MODEL_ENV = "EVE_CHAT_MODEL";
export const SUBAGENT_MODEL_ENV = "MODEL_NAME";
```

So the split is intended, and the factory must keep it. Worth noting for the implementation: the four subagents that
resolve `DEFAULT_MODEL_ID` read a **bare** `process.env.MODEL_NAME` rather than importing `SUBAGENT_MODEL_ENV`, so
using the constant is a genuine part of this cleanup rather than a preference.

### A guard this must keep green

`tests/dark-factory/model-key-lazy.test.ts` walks `agent/`, collects every file containing `createOpenAI(`, asserts
the list is non-empty and that none constructs at module scope. After this change the list holds **one** site - the
factory - and it must still build lazily. Its docblock also records a rejected approach worth not repeating: passing a
**resolver** as `apiKey` was tried and rejected by `tsc`, because this `@ai-sdk/openai` version types `apiKey` as a
string. The deferral has to be the provider construction, not the key.

## Out of scope

- Tracing (#847). The issue says so, and the subagents' identity is Eve's, derived from the agent directory.
- Renaming `MODEL_NAME` to `EVE_CHAT_MODEL`, or making the reviewers' literal use `DEFAULT_MODEL_ID`.
- Applying the mock fallback to the subagents.

## Decisions this plan makes (please confirm or redirect)

1. **Preserve both env names** rather than collapsing them.
2. **Preserve the reviewers' literal id** rather than normalizing them onto `DEFAULT_MODEL_ID`.
3. **Exclude the mock fallback** from the subagents, keeping today's behaviour exactly.
