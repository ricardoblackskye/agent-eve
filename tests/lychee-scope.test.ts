import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("excludes only the generated root lockfile from Lychee link checking", () => {
  const config = readFileSync(".mega-linter.yml", "utf8");
  const pattern = config.match(/^SPELL_LYCHEE_FILTER_REGEX_EXCLUDE: '([^']+)'\r?$/m)?.[1];
  expect(pattern).toBeDefined();
  const excluded = new RegExp(pattern!);
  for (const name of ["package-lock.json", "/github/workspace/package-lock.json"]) {
    expect(excluded.test(name)).toBe(true);
  }
  for (const name of ["package.json", "docs/package-lock.json", "docs/package-lock.json.md", "docs/README.md"]) {
    expect(excluded.test(name)).toBe(false);
  }
});
