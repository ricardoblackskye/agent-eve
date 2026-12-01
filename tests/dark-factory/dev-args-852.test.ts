/**
 * #852 - the launcher must pass its own arguments to the dev entry.
 *
 * Playwright starts the app with `npm run dev -- --hostname 127.0.0.1 --port 3000`. A launcher that drops those
 * arguments binds Next somewhere the tests are not looking, and the failure mode is confusing rather than obvious:
 * the web server ANSWERS, so most specs pass, while Next rejects `127.0.0.1` as a dev origin and the client-rendered
 * pages - charts, tables, Mermaid diagrams - come up incomplete. Sixteen E2E cases fail for one dropped flag.
 *
 * The cases assert the arguments themselves rather than the source text, plus one wiring case: a pure helper that
 * forwards correctly still leaves the suite broken if `main` never hands it the process arguments.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { devCommand } from "../../scripts/df-dev";

describe("#852 the launcher forwards its arguments to the dev entry", () => {
  it("passes its own arguments through, after the dev subcommand", () => {
    const { args } = devCommand(["--hostname", "127.0.0.1", "--port", "3000"]);
    const at = args.indexOf("dev");
    expect(
      at,
      "the entry must still run its dev subcommand",
    ).toBeGreaterThanOrEqual(0);
    expect(args.slice(at + 1)).toEqual([
      "--hostname",
      "127.0.0.1",
      "--port",
      "3000",
    ]);
  });

  it("runs a plain dev entry when it is given no arguments", () => {
    const { args } = devCommand([]);
    expect(args.indexOf("dev")).toBeGreaterThanOrEqual(0);
    expect(args).toHaveLength(args.indexOf("dev") + 1);
  });

  it("WIRING: main hands the process arguments to the dev entry", () => {
    const source = readFileSync(
      resolve(process.cwd(), "scripts/df-dev.ts"),
      "utf8",
    );
    // The CALL with its argument, not the bare identifier: a declaration or an import would satisfy the latter.
    expect(source).toMatch(/devCommand\(\s*process\.argv\.slice\(2\)/u);
  });
});
