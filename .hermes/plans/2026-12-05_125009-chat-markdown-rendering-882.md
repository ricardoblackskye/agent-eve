# 882 - Render the agent's markdown in the chat instead of showing it raw

**Branch:** `fix/882-chat-markdown-rendering`
**Issue:** #882
**Date:** 2026-12-05

## What is wrong

`app/chat.tsx` maps each agent part straight into a paragraph with no markdown pass:

```tsx
{msg.parts.map((part, i) =>
  part.type === "text" ? <p key={part.id ?? i}>{part.text}</p> : null,
)}
```

A reply containing `### Blocking Questions:`, `**Footer Content**:`, `` `product-owner` `` and a `1. 2. 3.` list is
therefore displayed exactly as typed, inside one paragraph. Observed live: a `product-owner` subagent reply (the
turn run to verify #847's runtime evidence) arrived as a single unreadable block.

`app/globals.css` compounds it - `.message` has no rules for `p`, `ul`, `ol`, `h3`, `pre`, `code` or `a`, so even
correctly split content has nowhere to get spacing from.

## Why this is a reuse rather than a new dependency

`react-markdown` and `remark-gfm` are **already dependencies** and `app/documentation/[slug]/page.tsx` already
renders with them:

```tsx
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
<ReactMarkdown remarkPlugins={[remarkGfm]} components={{ code: ... }}>
```

The change is to use the same component for assistant text, and to style what it emits.

## Traps found while diagnosing

1. **`.message strong` is the role label, not markdown bold.** It is `display:block`, `text-transform:uppercase`,
   `opacity:0.6`, sized for the `Eve`/`USER` tag that `app/chat.tsx:55` renders as `<strong>`. Once markdown
   renders, every `**bold**` in a reply inherits that rule and becomes a block uppercase label. Scoping the label
   is a prerequisite, not a nicety - otherwise this change makes replies look worse.
2. **Styling is half the work.** Markdown without rules for `p`/`ul`/`li`/`h3`/`pre`/`code`/`a` inside `.message`
   swaps one unreadable block for an unstyled one.
3. **Client bundle.** `react-markdown` is currently pulled in only by the documentation and release-notes pages
   (server components). `/` is a client component, so this adds the parser to the client bundle. Measure before and
   after and record the number in the PR.
4. **Streaming partials.** `part.text` grows chunk by chunk, so the parser runs over incomplete markdown. Acceptable,
   but a partial table or fence can flash and GFM parsing on every chunk has a cost on a long reply. Measure; if it
   is material, memoise on the text.
5. **Safety.** `react-markdown` escapes HTML by default and the codebase does not use `rehype-raw`, so no
   `dangerouslySetInnerHTML` is introduced. Keep it that way; do not add `rehype-raw` for convenience.
6. **Any CSS change must update `tests/fixtures/df-css-baseline.json`.** `tests/css-nesting-migration.test.ts`
   (#241) asserts EXACT equality of the resolved CSS bag, and the fixture holds **225** entries today. Scoping the
   label and adding the markdown rules both change that bag, so the fixture moves in the same commit or the suite
   goes red. Style rules must also be written **flat** - no `&`-suffix nesting, which is SCSS syntax that Lightning
   CSS does not accept as CSS nesting.

*Traps 1-5 were found while diagnosing. Trap 6 was found by reviewing the product-owner subagent's story for an
unrelated footer task, which read the same repo and surfaced the CSS-baseline invariant this plan had missed.*

## Tasks

- **T1 (RED)** - Vitest component test: a markdown reply (heading, bold, inline code, fenced code, list, link)
  renders `<h3>`, `<ul>/<li>`, `<code>`, `<pre>`, `<a>`; and the raw markers (`**`, `###`) appear **nowhere** in
  the rendered text. Genuinely red today: the text renders raw.
- **T2 (GREEN)** - Render assistant text parts through `ReactMarkdown` with `remarkGfm`. User parts stay plain text:
  a user's message is not markdown and must not be reinterpreted.
- **T3 (RED)** - Guard the label collision: a test asserting the role label is a dedicated element/class and that
  `globals.css` has no `.message strong` rule that a reply's bold could match. Fails today.
- **T4 (GREEN)** - Introduce the label class (keeping the visible design identical) and add `.message` rules for
  the emitted block elements, reusing existing tokens. Written flat (trap 6), and
  `tests/fixtures/df-css-baseline.json` is updated in the same commit.
- **T5** - Extend `e2e/chat.spec.ts` with an assertion that a real reply's structure is rendered, following the
  spec's existing pattern for driving a turn. Do not add a new spec file.
- **T6** - Ratchet `coverage-baseline.json` to whatever the new floor is; `app/chat.tsx` stays at its current level
  or better.
- **T7** - Record the decision in `app/README.md` (the interface doc for this surface).

## Verification (all of it, before the PR)

- `npx vitest run` - full suite, no regressions.
- `npx playwright test e2e/chat.spec.ts` - against a dev server started the way `webServer` starts it
  (`--hostname 127.0.0.1 --port 3000`), or the lazy imports never settle.
- `npx vitest run tests/css-nesting-migration.test.ts` explicitly - the exact-equality CSS baseline is the one
  suite most likely to fail on this change, and it should be seen failing for the right reason before the fixture
  is updated, not discovered in CI.
- `npx tsc --noEmit`.
- cspell and the pinned markdown linters on changed files only.
- The client bundle delta for `/`, recorded in the PR (trap 3).

## Out of scope

- Mermaid or KaTeX rendering in the chat. The documentation page renders mermaid; the chat does not need to, and
  adding a diagram renderer to a chat reply is a different story.
- A design refresh of the bubble, or CSS custom-property tokens (separate refactor).
- The documentation and release-notes pages, which already render correctly.

## Decisions this plan makes (please confirm or redirect)

1. **Assistant text only** is rendered as markdown; user messages stay literal.
2. **The label is scoped by class**, not a positional selector, so a reply's first bold is not mistaken for the label.
3. **No new dependency** - reuse `react-markdown`/`remark-gfm`.
