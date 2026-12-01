/**
 * #850 - the local entry must supply the tracing environment to the processes it starts.
 *
 * The symptom is silent: a chat started locally is traced into Eve's own local store, while the configured
 * destination receives nothing, because the key lives in `.env.local` and no process on that path loads it.
 * The destination is fail-open, so nothing errors - which is why this needs a guard rather than an operator
 * noticing.
 *
 * The cases below assert the DATA FLOW, not the source text: a value that only the file defines reaches the
 * environment, and a value the shell exported survives. The two wiring cases exist because the failure mode
 * they prevent is a launcher that is written but never used - a test of the function alone would still pass
 * with `package.json` pointing somewhere else.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { localDevEnv } from "../../scripts/df-dev";

const PROBE = "DF_850_PROBE";
const temporary: string[] = [];

/** A directory holding a `.env.local` with the given lines. */
function envDir(lines: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "df850-"));
  temporary.push(dir);
  writeFileSync(join(dir, ".env.local"), lines.join("\n") + "\n", "utf8");
  return dir;
}

afterEach(() => {
  delete process.env[PROBE];
  while (temporary.length > 0) {
    rmSync(temporary.pop() as string, { recursive: true, force: true });
  }
});

describe("#850 the local entry supplies the environment its children need", () => {
  it("supplies a variable that only the local env file defines", () => {
    const dir = envDir([`${PROBE}=abc123`]);
    const supplied = localDevEnv(dir);
    expect(supplied).toContain(PROBE);
    expect(process.env[PROBE]).toBe("abc123");
  });

  it("keeps a value the shell already exported rather than overriding it", () => {
    const dir = envDir([`${PROBE}=from-file`]);
    process.env[PROBE] = "from-shell";
    const supplied = localDevEnv(dir);
    expect(supplied).not.toContain(PROBE);
    expect(process.env[PROBE]).toBe("from-shell");
  });

  it("is not an error when there is no local env file at all", () => {
    const dir = mkdtempSync(join(tmpdir(), "df850-empty-"));
    temporary.push(dir);
    expect(() => localDevEnv(dir)).not.toThrow();
    expect(localDevEnv(dir)).toEqual([]);
  });

  it("WIRING: the dev script routes through this launcher", () => {
    const pkg = JSON.parse(
      readFileSync(resolve(process.cwd(), "package.json"), "utf8"),
    ) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts.dev).toContain("df-dev");
  });

  it("WIRING: the launcher loads the local env and hands the environment to the child", () => {
    const source = readFileSync(
      resolve(process.cwd(), "scripts/df-dev.ts"),
      "utf8",
    );
    // The CALL, not the import line: a bare identifier assertion is satisfied by `import { loadLocalEnv }`.
    expect(source).toMatch(/loadLocalEnv\(/u);
    // The property that makes the fix work - the child inherits this process's environment.
    expect(source).toMatch(/env:\s*process\.env/u);
    expect(source).toMatch(/spawn\(/u);
  });
});
