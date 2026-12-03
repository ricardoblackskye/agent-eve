/**
 * #816 R4 — the lens contract must require a `path:line` citation.
 *
 * A reader has to be able to locate a finding and tell changed code from pre-existing code. The rule belongs
 * in each lens's instructions, because the instructions file IS the lens contract (the worker prompt is only
 * round context). This asserts the rule is present in every lens, so it cannot be dropped by a later edit.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROLES = ["reviewer-security", "reviewer-code", "reviewer-tester"] as const;

const instructions = (role: string): string =>
  readFileSync(
    join(process.cwd(), "agent", "subagents", role, "instructions.md"),
    "utf8",
  ).toLowerCase();

describe("#816 R4 reviewer citation contract", () => {
  it.each(ROLES)("%s instructions require a path:line location", (role) => {
    expect(instructions(role)).toContain("path:line");
  });
});
