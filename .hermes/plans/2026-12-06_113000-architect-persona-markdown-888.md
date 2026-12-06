# The Architect's persona gets a markdown authoring home (#888)

**Status:** Planned. **Branch:** `feat/888-architect-persona-markdown`

## The gap, precisely

The Developer already follows the convention this issue asks for:

```
docs/dark-factory/developer/instructions.md     <- authored here
scripts/sync-developer-persona.ts               <- renders the module (--check supported)
agent/lib/dark-factory/developer-identity.ts    <- GENERATED - do not edit by hand
tests/dark-factory/developer-persona.test.ts    <- fails on drift
```

The **Architect is the outlier**: `architect-identity.ts` is hand-written, so its persona has no markdown authoring
home. `sandbox-identity.ts` is not a persona (it is the sandbox git author identity, #853) and is out of scope.

## The constraint that shapes everything

A `.md` **cannot** live under `agent/lib/`: Eve's discovery validates that tree and rejects a bare markdown file.
`npm run eve:build` fails with one present and passes without it, and nothing local catches it - not the tests, not
`tsc`, not cspell, not markdownlint, not `npm run build`. A runtime file read is also dropped by output tracing.

So: markdown lives **outside** `agent/lib/`, and the module that ships it is **generated** from it. The shipped
module therefore necessarily contains the prose, which is why the original AC ("absent from `*.ts`") was
unsatisfiable - it failed the Developer, which already does the right thing.

## Design

**`docs/dark-factory/architect/instructions.md`** - the authoring home, with marker-delimited sections, mirroring the
Developer's file exactly:

```
<!-- architect-persona:start identity -->
You are Eve's autonomous Architect Agent.
<!-- architect-persona:end identity -->
```

**The security instruction is the one real difference.** `architect-identity.ts` exports a *function*, not a
constant:

```ts
export function architectSecurityInstruction(section: "user_story" | "reviewer_feedback"): string
```

It interpolates the section name into a fixed sentence. The markdown holds the sentence as a **template with a
`{{section}}` placeholder**, and the generator emits the function with that substitution. Keeping the function
hand-written while generating only the constants would leave persona prose outside markdown - the thing this issue
exists to fix - so the generator emits both.

**`scripts/sync-architect-persona.ts`** - mirrors the Developer's: parse marked sections, render the module, support
`--check` (non-zero exit on drift). Exports `INSTRUCTIONS_RELATIVE_PATH` and `MODULE_RELATIVE_PATH` so the drift test
can import them rather than duplicating paths.

**`tests/dark-factory/architect-persona-drift.test.ts`** - asserts the committed module equals the rendered one, so
editing the markdown or the module alone fails.

## Steps

1. Write `docs/dark-factory/architect/instructions.md` with the two sections, prose moved **byte-for-byte**.
2. Write `scripts/sync-architect-persona.ts` (parse / render / `--check`), mirroring the Developer's.
3. Generate `architect-identity.ts` from it; diff against the committed file to prove the exports are unchanged.
4. Add the drift test.
5. Add the Dark Factory roles to the persona table in `AGENTS.md`.
6. Add a guard that no `.md` exists under `agent/lib/` (the constraint that motivated the whole design).

## Acceptance criteria

- [ ] The Architect's persona is authored in `docs/dark-factory/architect/instructions.md`, outside `agent/lib/`,
      byte-for-byte identical to today's text.
- [ ] `architect-identity.ts` is generated from it by `scripts/sync-architect-persona.ts`, supporting `--check`.
- [ ] A drift test fails when the markdown and the module disagree.
- [ ] The assembled prompts are unchanged: `architect-persona` / `developer-persona` golden snapshots pass
      unmodified.
- [ ] `AGENTS.md`'s persona table names the Dark Factory roles.
- [ ] No `.md` under `agent/lib/` (guarded by a test, since `eve build` is the only thing that catches it today).

## Risks

- **The generated module must be byte-identical in behaviour.** The safest proof is a diff of the generated file
  against the committed one: the export names and string values must match exactly, with only the header comment
  changing. The golden snapshots are the backstop.
- **The `{{section}}` substitution must not alter the sentence.** The template renders to exactly today's two lines;
  a test asserts the rendered function's output for both section values.
- **This is not a redo of #630/#631.** The relocation out of the large classes stays; only the authoring home changes.

## Evidence required before the PR

- `npx tsx scripts/sync-architect-persona.ts --check` exits 0.
- The generated-module diff shows only the header comment changed.
- `architect-persona` / `developer-persona` golden snapshots pass.
- `npx vitest run tests/dark-factory/` green.
- `npm run eve:build` green.
- cspell via the MegaLinter-shaped invocation (not the plain form - see the cspell skill).
