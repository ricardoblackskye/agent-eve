/**
 * #847 - the roles the factory drives, named once.
 *
 * RED stub. The behaviour this exports is asserted in
 * `tests/dark-factory/tracing-role-coverage-847.test.ts`; the bodies land in the GREEN commit
 * immediately after, so the failing case is about behaviour rather than a missing import.
 */

export const RUNNER_ROLES = [] as readonly string[];

export function roleTelemetry(_role: string): unknown {
  throw new Error("not implemented");
}
