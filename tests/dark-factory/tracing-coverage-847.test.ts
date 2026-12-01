/**
 * #847 - every call into Eve must be traceable, and a surface added later must not be able to ship untraced.
 *
 * The property under guard is the single declaration: the destination is declared once, at the instrumentation
 * sites, and every surface - the chat route, the dispatch entry, an eval, a script - inherits it. A surface that
 * declares its own destination, or disables the declared one, rows against that without failing anything: the app
 * still works, the traces are simply gone for that path. That is the failure this file exists to make loud.
 *
 * The two CONTROL cases are what make the guard worth having - an assertion that cannot fail is a comment. They
 * hand the checker a deliberately bad source, so a checker that always returns "no violations" is caught here
 * rather than in production.
 *
 * What this deliberately does NOT prove: that a span actually reaches the destination at runtime. That needs a
 * live destination, and the operator's dashboard is the instrument - recorded as T1 in the plan for #847.
 */
import { describe, expect, it } from "vitest";

import {
  DECLARATION_CALLS,
  findTelemetryDeclarations,
  isSurfacePath,
  surfaceFiles,
} from "../support/tracing-coverage";

describe("#847 the tracing-coverage invariant", () => {
  it("no surface declares or disables a destination, so every one inherits the single declaration", () => {
    const violations = findTelemetryDeclarations(surfaceFiles(process.cwd()));
    expect(
      violations,
      "a surface declares or disables telemetry: it must consume the declaration in agent/instrumentation " +
        "rather than make or unmake its own, or the traces for that path disappear silently",
    ).toEqual([]);
  });

  it("CONTROL: a surface that declares its own destination IS reported", () => {
    const violations = findTelemetryDeclarations([
      {
        path: "app/api/eve/v1/[...slug]/route.ts",
        source:
          "const destination = otelIntegration({ traceExporter: exporter });",
      },
    ]);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.call).toBe("otelIntegration(");
  });

  it("CONTROL: a surface that silently DISABLES tracing IS reported", () => {
    const violations = findTelemetryDeclarations([
      {
        path: "scripts/some-script.ts",
        source: "export default disableInstrumentation();",
      },
    ]);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.call).toBe("disableInstrumentation(");
  });

  it("the instrumentation sites themselves are not surfaces, so the real destinations are allowed", () => {
    expect(isSurfacePath("agent/instrumentation/langsmith.ts")).toBe(false);
    expect(isSurfacePath("agent/lib/instrumentation/runner-telemetry.ts")).toBe(
      false,
    );
    expect(isSurfacePath("app/api/eve/v1/[...slug]/route.ts")).toBe(true);
    expect(isSurfacePath("scripts\\dark-factory-runner.ts")).toBe(true);
  });

  it("the surface set is enumerated from disk, so a file added later is checked without editing a list", () => {
    const files = surfaceFiles(process.cwd());
    expect(files.length).toBeGreaterThan(50);
    const paths = files.map((file) => file.path.replace(/\\/g, "/"));
    expect(paths).toContain("agent/agent.ts");
    expect(paths.every((path) => isSurfacePath(path))).toBe(true);
  });

  it("the vocabulary is call-site shaped, so a bare import is not mistaken for a declaration", () => {
    for (const call of DECLARATION_CALLS) {
      expect(call.endsWith("(") || call.startsWith("new ")).toBe(true);
    }
  });
});
