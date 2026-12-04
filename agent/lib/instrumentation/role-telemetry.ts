/**
 * #847 - the roles the factory drives, named once, and the telemetry that carries the name.
 *
 * WHY ONE SEAM. The runner makes its own model calls, so it is the only place a role's identity can be
 * attached by hand: `scripts/dark-factory-runner.ts` carried `functionId: "architect" | "developer"` as
 * two inline string literals. A literal per call site is a rule nobody can enumerate, so a third
 * runner-driven role would have copied a string rather than consuming a seam - and nothing would have
 * failed when it forgot. The canonical list and the helper below are what the role-coverage guard
 * enumerates instead.
 *
 * WHAT THIS IS NOT. This seam covers the RUNNER's own calls only. The subagents are driven by Eve's
 * harness, which stamps `gen_ai.agent.name` itself, derived from the agent's own definition - and
 * `node_modules/eve/dist/src/public/definitions/agent.d.ts` instructs authors not to write a `name`
 * field. Inventing role names for that path would duplicate the framework's identity and drift from it,
 * so the repo proves the harness half arrives rather than authoring it.
 *
 * CONTENT IS OFF, for the same reason as the server path: a run's prompt and completion are an
 * operator's private issue text and repository. `functionId` is the AI SDK's own grouping key, so
 * LangSmith reads it as the span's function and the roles stay separable while the content does not
 * travel. Fail-open lives in the registration, not here - this module never touches the key.
 */

/**
 * The roles the runner drives directly, in one place. A role that is missing here cannot be stamped,
 * and the guard in `tests/dark-factory/tracing-role-coverage-847.test.ts` fails on that rather than
 * letting the call site carry a literal again.
 */
export const RUNNER_ROLES = ["architect", "developer"] as const;

export type RunnerRole = (typeof RUNNER_ROLES)[number];

/**
 * The AI SDK's telemetry option, narrowed to what this repo sets: the role that produced the call, and
 * both content flags off. Typed structurally rather than imported so the shape is visible here; the
 * call sites are what hold it to the framework's real option type.
 */
export interface RoleTelemetry {
  readonly functionId: RunnerRole;
  readonly recordInputs: false;
  readonly recordOutputs: false;
}

const RUNNER_ROLE_SET: ReadonlySet<string> = new Set(RUNNER_ROLES);

/** True when the runner drives this role itself. Narrows, so a call site cannot pass an unlisted name. */
export function isRunnerRole(value: string): value is RunnerRole {
  return RUNNER_ROLE_SET.has(value);
}

/**
 * The role a subagent declaration names. Eve derives `gen_ai.agent.name` from the agent's own
 * definition (the app-root basename) and instructs authors not to write a `name` field, so the
 * directory IS the identity - this reads it rather than inventing one, and a path that is not a
 * subagent declaration is refused so a caller cannot quietly stamp the wrong thing.
 */
export function subagentRole(declarationPath: string): string {
  const match = /^agent\/subagents\/([^/]+)\/agent\.ts$/.exec(declarationPath.replace(/\\/g, "/"));

  if (match?.[1] === undefined) {
    throw new Error(
      `subagentRole: "${declarationPath}" is not a subagent declaration ` +
        "(expected agent/subagents/<role>/agent.ts).",
    );
  }

  return match[1];
}

/**
 * The telemetry a runner call carries, so the trace records which role produced it and no content.
 *
 * Throws on an unlisted role rather than stamping it: a name the guard does not know is exactly the
 * silent drift this seam exists to prevent, and failing here is what makes the CONTROL case meaningful.
 */
export function roleTelemetry(role: string): RoleTelemetry {
  if (!isRunnerRole(role)) {
    throw new Error(
      `roleTelemetry: "${role}" is not a role the runner drives. ` +
        `Declared runner roles: ${RUNNER_ROLES.join(", ")}.`,
    );
  }

  return { functionId: role, recordInputs: false, recordOutputs: false };
}
