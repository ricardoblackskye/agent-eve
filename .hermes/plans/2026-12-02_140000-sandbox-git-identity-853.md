# Plan — #853: verified Git author/committer identity in sandbox images

## Problem

The **isolated** run path (`DF_SANDBOX_DRIVER=opensandbox`, the #803 default) commits the
Developer Agent's work **inside the sandbox** (`commitAndPushFromSandbox`, ADR 0036 vault
path). Nothing provisions a Git identity there, so the commit fails:

```
git commit failed (exit 128): Author identity unknown
fatal: unable to auto-detect email address (got 'node@….none')
```

The **host** push path (`scripts/dark-factory-runner.ts` STEP 6, `git commit` on the host +
`gitPushWithVault`) always worked because it inherits the operator's global git identity.
`git log -S 'user.email'` over the image and the runner shows no identity was ever set — the
sandbox path never had one. The Dockerfile comment claiming the copied `.git` carries the
identity is wrong: the host identity lives in the global gitconfig, not in `.git/config`.

## Deliverables (from #853)

1. **Image** provisions an explicitly approved author **and** committer identity for the
   runtime user, without baking credentials. Documented for custom images.
2. **`verify-image.ts`** exercises a real disposable commit (networking off, no host config,
   no identity env from the harness), checks **author and committer**, fails if either missing.
3. **Runner** rejects an unconfigured image **before** model-driven coding, naming the image,
   the missing identity, and the setup/verify procedure. It never sets an identity at runtime.
4. Tests cover configured + missing paths; rebuild the WebFeedPOC image under a new tag and
   re-run an approved local test, verifying the **branch and PR**.

## Design

- New module `agent/lib/dark-factory/sandbox-identity.ts`:
  - `SANDBOX_GIT_IDENTITY` — the approved identity (name + email only; **not** a credential).
  - Pure helpers: `missingIdentityFields`, `parseCommitIdentity`, `commitIdentityGaps`.
  - `checkSandboxCommitIdentity({ runGit, workspaceDir, image })` — **reads** the sandbox
    checkout's `user.name`/`user.email`; a missing value is a refusal, never a repair.
- Runner: call it immediately after `ensureSandboxRepo` succeeds and before the coding loop.
- Dockerfile: `git config --global user.name/user.email` as the `node` user, ARG-overridable.
- `verify-image.ts`: add a disposable `git commit --allow-empty` in a temp dir and assert the
  author + committer metadata (needs in-sandbox git → the vault capability).

## Out of scope

The WebFeedPOC footer change and further Eve 1.6.1 migration work.
