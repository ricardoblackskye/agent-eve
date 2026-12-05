import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * #904 - a deliberately-red eval must name the issue that owns it.
 *
 * A known-red eval fails the production path on every merge, which is deliberate. What was missing is anything
 * that carries it: `orchestrator-routing` was merged red, failed every production run, and was noticed only
 * because someone read the pipeline output.
 *
 * The marker is a COMMENT, not a field: `EveEvalDefinition` is `EveEvalInput & { _tag }`, so an extra property
 * is a TypeScript excess-property error - and a marker must not be able to break the eval it annotates.
 *
 *   // known-red: #900 - the persona names roles that are not declared subagents
 */

const EVALS_DIR = "evals";
const MARKER = /^\s*\/\/\s*known-red:\s*(#[0-9]+)\s*[-\u2014]\s*(\S.*)$/m;

export type KnownRed = { id: string; issue: string; reason: string };

/** Parse a `known-red:` marker. Returns null when the file carries none. Throws on a malformed one. */
export function parseKnownRed(id: string, text: string): KnownRed | null {
  const loose = /^\s*\/\/\s*known-red:/m.test(text);
  if (!loose) return null;

  const match = MARKER.exec(text);
  if (!match) {
    throw new Error(
      `${id}: a known-red marker must name an issue and a reason, as ` +
        `"// known-red: #123 - why this is red". A red eval with no owner is the state #904 exists to prevent.`,
    );
  }
  return { id, issue: match[1], reason: match[2].trim() };
}

function evalFiles(): string[] {
  return readdirSync(EVALS_DIR)
    .filter((f) => f.endsWith(".eval.ts"))
    .map((f) => join(EVALS_DIR, f));
}

describe("#904 a deliberately-red eval names its owner", () => {
  const files = evalFiles();

  it("has eval files to check", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("every marker in the suite is well-formed (issue + reason)", () => {
    const marked = files
      .map((p) => parseKnownRed(p, readFileSync(p, "utf-8")))
      .filter((m): m is KnownRed => m !== null);

    // Report the list, so the count is visible on every run rather than only when it grows.
    if (marked.length > 0) {
      console.log(`known-red evals (${marked.length}):`);
      for (const m of marked) console.log(`  ${m.id} -> ${m.issue} - ${m.reason}`);
    }
    expect(marked.every((m) => /^#[0-9]+$/.test(m.issue))).toBe(true);
  });

  it("refuses a marker with no issue, and one with no reason", () => {
    // Fixtures, so the format is proven before the first real use.
    expect(() => parseKnownRed("x", "// known-red:")).toThrow();
    expect(() => parseKnownRed("x", "// known-red: #900")).toThrow();
    expect(parseKnownRed("x", "// nothing here")).toBeNull();
    expect(parseKnownRed("x", "// known-red: #900 - a real reason")).toEqual({
      id: "x",
      issue: "#900",
      reason: "a real reason",
    });
  });

  it("has no eval that is red in prose only (a bare marker outside the file header)", () => {
    // The marker must be its own line comment, so a mention in prose cannot stand in for a declaration.
    for (const p of files) {
      const text = readFileSync(p, "utf-8");
      const mentions = (text.match(/known-red/gi) ?? []).length;
      const declared = parseKnownRed(p, text) !== null;
      if (mentions > 0 && !declared) {
        throw new Error(`${p}: mentions known-red but carries no well-formed marker`);
      }
    }
    expect(true).toBe(true);
  });
});
