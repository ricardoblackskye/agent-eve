/**
 * Dark Factory — Execution Plan Domain Validator (#179).
 *
 * Pre-flight validation gate that evaluates an ExecutionPlan produced by the
 * Architect Agent before code generation begins. Ensures plans touch appropriate
 * repository domains (e.g. UI/Chat stories modify UI entrypoints) and that every
 * Acceptance Criterion from the User Story is mapped to an automated test case.
 */

import { normalize, isAbsolute } from "node:path";

export interface PlanTargetFile {
  path: string;
  action: "create" | "modify" | "replace";
  rationale: string;
}

export interface AcceptanceCriteriaTestMapping {
  acId: string;
  description: string;
  testFile: string;
  testCaseName: string;
}

/**
 * A task within the plan's approach (#365 Task 8).
 *
 * The canonical definition lives here, with the rest of the plan schema; the plan-file renderer imports
 * it rather than declaring its own, so the two cannot drift apart.
 */
export interface PlanTask {
  title: string;
  objective: string;
  files?: string[];
  steps?: string[];
  verification?: string;
}

export interface ExecutionPlan {
  storyId: number;
  title: string;
  summary: string;
  /**
   * How the change will be made, in prose.
   *
   * Optional on purpose: plans in flight and existing fixtures predate it, and the architect prompt is
   * what asks the model for it. The validator checks its shape when it is present.
   */
  approach?: string;
  /** The work broken into reviewable tasks. Optional for the same reason as `approach`. */
  tasks?: PlanTask[];
  targetFiles: PlanTargetFile[];
  acceptanceCriteriaMap: AcceptanceCriteriaTestMapping[];
  /**
   * #780 (R3): the substitution the plan is making, when it chooses a path other than the surface the story names.
   *
   * Optional on purpose, like `approach`: plans in flight and existing fixtures predate it, and the architect prompt
   * is what asks the model for it. The validator requires it whenever the plan targets something other than a KNOWN
   * named surface, so its absence is not a loophole - it is the refusal.
   */
  substitution?: SubstitutionDeclaration;
  dependencies?: string[];
}

/**
 * #780 (R3): a substitution must be DECLARED, not silent.
 *
 * The requirement: a plan that chooses a path other than the surface the story names must state which won and why,
 * at the top of the plan as one line. A silent substitution is refused, and where the story names a surface the plan
 * cannot write, the plan refuses with its reason rather than quietly changing something else.
 *
 * The reason for the choice already existed - in the architect's log and in the approach prose - but the plan itself
 * never stated the action it was taking, which is how a misclassified create survived three live runs of the same
 * story while every gate stayed green. Making the approver infer the decision is the defect.
 */
export interface SubstitutionDeclaration {
  /** The path the plan chose to write. */
  chosen: string;
  /** The surface the story named, which the plan did not choose. */
  named: string;
  /** Why the plan chose otherwise, in the plan's own words. */
  reason: string;
}

/**
 * A backslash, built from its character code rather than written as a literal.
 *
 * Not cleverness for its own sake: a backslash inside a generated source file is the documented trap in this
 * workspace (a heredoc eats it), and it silently produced a no-op replace on the first attempt at this rule. A
 * character code cannot be mangled in transit.
 */
const BACKSLASH = String.fromCharCode(92);

/** Paths are compared after normalizing separators and a leading dot-slash, so a legitimate plan is not refused. */
function normalizeTargetPath(path: string): string {
  const slashed = path.trim().split(BACKSLASH).join("/");
  return slashed.startsWith("./") ? slashed.slice(2) : slashed;
}

/**
 * True when the plan targets something other than the surface its story names, and does not declare the substitution.
 *
 * Direction of safety, and the reason this is not a blanket refusal:
 * - Only a KNOWN named surface can be substituted away from. When discovery could not resolve one, no declaration is
 *   demanded - refusing plans for a reason the plan cannot act on is how a guard gets worked around.
 * - A declaration satisfies the check. This rule bans SILENT substitutions, not substitutions: naming a different
 *   surface is often correct, and the plan is expected to say so.
 *
 * The caller refuses on true. It must never widen what the plan may target to accommodate the choice - that is R2's
 * pathsOutsideApprovedSet, one layer later.
 */
export function undeclaredSubstitution(input: {
  targetPaths: readonly string[];
  namedSurface?: string | null;
  declaration?: SubstitutionDeclaration | null;
}): boolean {
  const named = input.namedSurface ? normalizeTargetPath(input.namedSurface) : "";
  if (named.length === 0) return false;
  if (input.declaration) return false;
  return !input.targetPaths.some((path) => normalizeTargetPath(path) === named);
}

/**
 * #785: an acceptance criterion mapped to a test file the plan will neither write nor find.
 *
 * A mapping may point at a file the plan will WRITE (in `targetFiles`) or at one that already EXISTS. It may not
 * point at a file that is neither: that mapping can never be satisfied by anything the run does, and the AC matrix
 * would certify a criterion against a file the run was never able to touch - #764's defect one layer earlier, in the
 * artifact approval rests on.
 *
 * Deliberately NOT the stricter "must be in targetFiles": reusing an existing suite to cover a criterion is correct
 * behaviour, and a rule that refuses correct plans is the one that gets worked around.
 *
 * `knownFiles` of undefined/null means NO FILE LIST WAS SUPPLIED, which is not the same as an empty repository, so
 * nothing is reported. An empty array IS a statement, and does report. The two look alike and mean opposite things.
 */
export function acTestFileUnresolvable(input: {
  testFile: string;
  targetPaths: readonly string[];
  knownFiles?: readonly string[] | null;
}): boolean {
  const wanted = normalizeTargetPath(input.testFile);
  if (wanted.length === 0) return false;
  if (input.targetPaths.some((path) => normalizeTargetPath(path) === wanted)) return false;
  if (input.knownFiles === undefined || input.knownFiles === null) return false;
  return !input.knownFiles.some((path) => normalizeTargetPath(path) === wanted);
}

export interface PlanValidationResult {
  valid: boolean;
  errors: string[];
  /**
   * Machine-readable codes for the rules that fired, so a caller can act on WHY rather than matching on
   * message text (#381 R2). Optional: existing callers ignore it.
   */
  codes?: string[];
}

const UI_SIGNALS = [
  /\bchat ui\b/i,
  /\bweb ui\b/i,
  /\buser navigates\b/i,
  /\bpage loads\b/i,
  /\bbrowser redirects\b/i,
  /\bconsent screen\b/i,
  /\baccess denied (page|screen|message)\b/i,
];

/**
 * The story's acceptance-criteria section, or an empty string when it has none (#555).
 *
 * Scoped to the SECTION rather than the whole body, because scanning everything is wrong in both directions and
 * both were measured on real issue bodies: a passing mention of "AC6" in prose became the only criterion the
 * coverage rule checked (a body whose four real criteria were checkboxes), and criteria written as checkboxes were
 * invisible to it altogether.
 *
 * A section opens at a heading naming acceptance criteria, or at a bold label (`**Acceptance Criteria**`) - both
 * are how these are actually written. A heading section runs to the next heading of the same or a higher level, so
 * a deeper heading inside it does not end it. A list with no label at all is deliberately NOT a section: prose
 * criteria stay uncheckable rather than becoming a false positive.
 */
function acceptanceCriteriaSection(storyText: string): string {
  const lines = storyText.split("\n");
  const heading = /^(#{1,6})\s*(.+)$/;
  // A bold label on its own line is how this repository writes section names in story text as often as it uses a
  // heading (`**Acceptance Criteria**`), so both open a section.
  const boldLabel = /^\*\*(.+?)\*\*:?\s*$/;
  let start = -1;
  let level = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const asHeading = heading.exec(line);
    const asBold = asHeading ? null : boldLabel.exec(line);
    if (!asHeading && !asBold) {
      continue;
    }
    const text = asHeading ? asHeading[2] : (asBold as RegExpExecArray)[1];

    if (start === -1) {
      if (/acceptance criteria/i.test(text)) {
        start = i + 1;
        level = asHeading ? asHeading[1].length : 0;
      }
      continue;
    }

    // Inside the section: a heading of the same or a higher level ends it. A bold-label section ends at the next
    // heading of any level, or at the next bold label.
    if (asHeading && (level === 0 || asHeading[1].length <= level)) {
      return lines.slice(start, i).join("\n");
    }
    if (asBold && level === 0) {
      return lines.slice(start, i).join("\n");
    }
  }

  return start === -1 ? "" : lines.slice(start).join("\n");
}

/** A bullet, optionally a markdown checkbox - the form this repository writes acceptance criteria in (#555). */
const CRITERIA_BULLET = /^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s*)?\S/;

/**
 * Extracts declared AC identifiers (e.g. AC1, AC2, AC-1) or indexed Given/When/Then blocks from story text.
 *
 * Order matters (#555): explicit labels within the acceptance-criteria section, then that section's own bullets
 * numbered in order, then - for a story written as Gherkin with no heading - the `- Given` bullets it documents.
 */
export function extractStoryAcceptanceCriteria(storyText: string): string[] {
  const acIds = new Set<string>();
  const section = acceptanceCriteriaSection(storyText);

  // Pattern 1: explicit AC labels like AC1:, AC 1, AC-1 - declared WITHIN the section. Declared means at the start
  // of a line, optionally behind a bullet marker or bold emphasis. A label embedded mid-sentence is a MENTION, not
  // a criterion: the real #518 body says "recorded there as AC6's unmet half" inside its criteria section, and
  // treating that as the criterion made the rule check a phantom while ignoring four real bullets.
  const declared = /^\s*(?:[-*+]|\d+\.)?\s*\*{0,2}(AC-?\d+)\b/gim;
  for (const match of section.matchAll(declared)) {
    acIds.add(match[1].toUpperCase().replace("-", ""));
  }
  if (acIds.size > 0) {
    return Array.from(acIds);
  }

  // Pattern 2: the section's own bullets, numbered in order. `- Given` blocks land here too.
  if (section !== "") {
    let count = 1;
    for (const rawLine of section.split("\n")) {
      if (CRITERIA_BULLET.test(rawLine)) {
        acIds.add(`AC${count}`);
        count++;
      }
    }
    if (acIds.size > 0) {
      return Array.from(acIds);
    }
  }

  // Pattern 3: the documented Given/When/Then fallback, for a story written without a heading.
  let count = 1;
  for (const rawLine of storyText.split("\n")) {
    const line = rawLine.trim().toLowerCase();
    if (line.startsWith("- given") || line.startsWith("* given")) {
      acIds.add(`AC${count}`);
      count++;
    }
  }

  return Array.from(acIds);
}

/**
 * What a story is scoped to, which decides whether a shell or a shared component is a legitimate target
 * (#381 R2, AC3).
 */
export type StoryScope = "page" | "shell" | "unspecified";

/** Signals that the story names ONE surface. */
const PAGE_SCOPE_SIGNALS: readonly RegExp[] = [
  /\b(?:main|home|landing|index|start|welcome|detail|details|settings|profile|checkout|login|sign[- ]?in|sign[- ]?up|dashboard|category|product|search|results?|error|not[- ]found)\s+page\b/i,
  /\bpage\b/i,
  /\b(?:screen|view|route)\b/i,
  /(?:^|\s)\/(?:[a-z0-9:_-]+)/i,
];

/**
 * Signals that the story is about something on EVERY route, in which case the shell is the correct target.
 *
 * `shell`, `wrapper` and `layout` belong here even when a story uses them loosely ("run the shell script"):
 * the shell reading only ever ALLOWS a target, so a false positive here cannot block a change.
 */
const SHELL_SCOPE_SIGNALS: readonly RegExp[] = [
  /\bevery\s+(?:page|route|screen|view)\b/i,
  /\ball\s+(?:pages|routes|screens|views)\b/i,
  /\b(?:nav|navbar|navigation|header|footer|sidebar|layout|shell|wrapper)\b/i,
  /\bglobal(?:ly)?\b/i,
];

/** The word "page" in a non-UI context: paging, page size, page count. */
const PAGE_NON_UI = /\bpage\s+(?:size|count|limit|fault)\b|\bpagination\b|\boffset\b/gi;

function isUsableText(storyText: string): boolean {
  return typeof storyText === "string" && storyText.trim() !== "";
}

/**
 * True when the story is about something rendered on EVERY route, so the application shell is the correct
 * target rather than a mistake. This takes precedence over the page signals: "the heading on every page" is
 * shell work, and a rule that refused it would block legitimate changes.
 */
export function isShellScopedStory(storyText: string): boolean {
  if (!isUsableText(storyText)) return false;
  return SHELL_SCOPE_SIGNALS.some((pattern) => pattern.test(storyText));
}

/**
 * True when the story names ONE surface, so a shell or a shared component is the wrong target for it.
 * False when the story is shell-scoped, because the shell-scoped reading wins.
 */
export function isPageScopedStory(storyText: string): boolean {
  if (!isUsableText(storyText)) return false;
  // The shell reading wins. A story about every route is shell work whatever else it mentions, and getting
  // this precedence wrong is how the rule would block a legitimate change instead of a mistaken one.
  if (isShellScopedStory(storyText)) return false;
  // "page" outside a UI context is not a surface: page size, page count, pagination. Strip those phrases
  // first, so a database story is not read as being about a screen.
  const withoutNonUi = storyText.replace(PAGE_NON_UI, " ");
  return PAGE_SCOPE_SIGNALS.some((pattern) => pattern.test(withoutNonUi));
}

/**
 * Validates an ExecutionPlan against the user story text and domain invariants.
 */
/** A file's role, as discovery classified it (#381 R1). */
export interface PlanFileRole {
  role: "route" | "shell" | "page" | "shared" | "component";
  /** The composition path that proves the role, quoted back in a refusal. */
  evidence?: string;
}

/**
 * What discovery found, so a plan can be judged against the repository rather than in the abstract.
 *
 * Optional by design: the validator stays a pure function of its arguments, and every existing caller
 * keeps behaving exactly as it did.
 */
export interface PlanValidationContext {
  roles?: Record<string, PlanFileRole>;
  /** The surface the story names, when discovery resolved one. */
  surface?: { route?: string; page?: string };
  /**
   * The repository's file list, so a target can be checked for EXISTENCE (#381 R2 Task 8).
   *
   * The live run invented five target files for a repository containing none of them; the model was told
   * about a missing `action` field instead of the fact that the files do not exist. Existence is
   * mechanical, which is exactly the kind of rule that belongs here rather than in the prompt alone.
   */
  files?: string[];
}

export function validateExecutionPlan(
  plan: ExecutionPlan,
  storyText: string,
  context?: PlanValidationContext,
): PlanValidationResult {
  const errors: string[] = [];
  const codes: string[] = [];

  // 0. Runtime schema integrity checks
  if (!plan || typeof plan !== "object") {
    return { valid: false, errors: ["Plan must be a valid non-null object."] };
  }
  if (typeof plan.storyId !== "number" || isNaN(plan.storyId)) {
    errors.push("Plan storyId must be a valid number.");
  }
  if (!plan.title || typeof plan.title !== "string") {
    errors.push("Plan title must be a non-empty string.");
  }

  // 1. Target files presence check
  if (!Array.isArray(plan.targetFiles) || plan.targetFiles.length === 0) {
    errors.push("Plan must specify at least one target file.");
    return { valid: false, errors };
  }

  // 1b. Existence (#381 R2 Task 8). A target the repository does not contain is not a plan, it is a guess.
  // Checked only when a file list is supplied, so every existing caller keeps its exact behaviour.
  if (Array.isArray(context?.files)) {
    for (const file of plan.targetFiles) {
      const targetPath = file?.path;
      if (typeof targetPath !== "string" || targetPath === "") continue;
      // #770: the action is checked against the repository in BOTH directions.
      //
      // A `create` target is defined as a file that does not exist yet, so its PRESENCE is the error - and that
      // is the case measured three times in one afternoon: a plan claiming `create` for an existing 340-line spec,
      // which the previous `if (file.action === "create") continue;` could never see because it skipped the check
      // and compared the plan to itself. A `modify`/`replace` target is the inverse (#454): its ABSENCE is the
      // error. Both directions are required; refusing only one is how the defect survived.
      if (file.action === "create") {
        if (context.files.includes(targetPath)) {
          errors.push(
            `Target file '${targetPath}' already exists in the repository, so it cannot be created: restate its ` +
              `action as 'modify'.`,
          );
          codes.push("target-exists");
        }
        continue;
      }
      if (!context.files.includes(targetPath)) {
        errors.push(
          `Target file '${targetPath}' does not exist in the repository: it is not in the file list, so it ` +
            `cannot be modified.`,
        );
        codes.push("target-missing");
      }
    }
  }

  // 2. Path safety check (no path traversal, relative paths only)
  for (const file of plan.targetFiles) {
    if (!file || typeof file !== "object") {
      errors.push("Target file entries must be objects.");
      continue;
    }
    const p = (file.path ?? "").trim();
    if (!p) {
      errors.push("Target file path cannot be empty.");
      continue;
    }
    if (file.action !== "create" && file.action !== "modify" && file.action !== "replace") {
      errors.push(
        `Target file '${p}' action must be 'create', 'modify', or 'replace' (received '${file.action}').`,
      );
    }
    if (p.includes("\0")) {
      errors.push(`Target file '${p}' contains a null byte.`);
      continue;
    }
    if (isAbsolute(p) || /^[A-Za-z]:/.test(p) || p.startsWith("\\\\") || p.startsWith("//")) {
      errors.push(`Target file '${p}' must be relative to repository root.`);
      continue;
    }
    const norm = normalize(p).replace(/\\/g, "/");
    if (norm === ".." || norm.startsWith("../") || norm.includes("/../")) {
      errors.push(`Target file '${p}' contains illegal path traversal ('..').`);
    }
  }

  // 2b. Plan structure (#365 Task 8): the shape of the approach and the tasks is checked when provided.
  // Both fields are OPTIONAL, so plans that predate them keep validating; the architect PROMPT is what
  // asks the model for them, and a malformed value is still refused.
  if (plan.approach !== undefined && String(plan.approach).trim() === "") {
    errors.push("Plan 'approach' must be a non-empty string when provided.");
  }
  if (plan.tasks !== undefined) {
    if (!Array.isArray(plan.tasks) || plan.tasks.length === 0) {
      errors.push("Plan 'tasks' must contain at least one task when provided.");
    } else {
      plan.tasks.forEach((task, index) => {
        const position = index + 1;
        if (!task || typeof task !== "object") {
          errors.push(`Plan task ${position} must be an object.`);
          return;
        }
        if (!task.title || String(task.title).trim() === "") {
          errors.push(`Plan task ${position} must have a non-empty 'title'.`);
        }
        if (!task.objective || String(task.objective).trim() === "") {
          errors.push(`Plan task ${position} must have a non-empty 'objective'.`);
        }
      });
    }
  }

  // 3. Domain relevance check: UI/Chat stories must touch app/ or components/
  const isUiStory = UI_SIGNALS.some((pattern) => pattern.test(storyText));
  if (isUiStory) {
    const hasUiTarget = plan.targetFiles.some(
      (f) =>
        f.path.startsWith("app/") ||
        f.path.startsWith("components/") ||
        f.path.startsWith("src/app/") ||
        f.path.startsWith("src/components/"),
    );
    if (!hasUiTarget) {
      errors.push(
        "UI/Chat story must modify or create files under app/ or components/ (e.g. app/page.tsx or app/chat.tsx).",
      );
    }
  }

  // 3b. Target role check (#381 R2 AC3). A story scoped to one page must not be planned against the shell or
  // against a component that is rendered elsewhere: that is the mistake that shipped twice, and R1's evidence
  // is what makes it detectable. The refusal names the file, the reason, and the page to use instead, because
  // a repair round that is told only "wrong target" simply re-guesses.
  //
  // The shell-scoped reading wins inside isPageScopedStory, so a change that genuinely belongs in the shell is
  // still accepted - the rule refuses mistaken targets, not legitimate ones.
  if (context?.roles && isPageScopedStory(storyText)) {
    const page = context.surface?.page;
    for (const file of plan.targetFiles) {
      const known = context.roles[file.path];
      if (!known || (known.role !== "shell" && known.role !== "shared")) continue;
      const what =
        known.role === "shell"
          ? "the application shell, which renders on every route"
          : "a shared component, which renders on more than one page";
      const proof = known.evidence ? ` [${known.evidence}]` : "";
      const instead = page ? ` Target ${page} instead.` : "";
      codes.push("target-role");
      errors.push(
        `Target '${file.path}' is ${what}${proof}, but the story is scoped to one page.${instead}`,
      );
    }
  }

  // 3c. Substitution DECLARATION check (#780 R3). A plan that targets something other than the surface its story
  // names must say so, at the top of the plan as one line; a silent substitution is refused. Deliberately narrow:
  // undeclaredSubstitution reports nothing when the named surface is UNKNOWN, because refusing plans for a reason
  // the plan cannot act on is how a guard gets worked around rather than respected.
  if (context?.surface?.page && isPageScopedStory(storyText)) {
    const named = context.surface.page;
    if (
      undeclaredSubstitution({
        targetPaths: plan.targetFiles.map((file) => file.path),
        namedSurface: named,
        declaration: plan.substitution,
      })
    ) {
      codes.push("undeclared-substitution");
      errors.push(
        `Target set does not include '${named}', the surface this story names, and the plan declares no substitution. ` +
          `Either add ${named} to targetFiles, or declare the choice as one line at the top of the plan: ` +
          `Substituted: <chosen path> for ${named}, because <reason>.`,
      );
    }
  }

  // Acceptance Criteria mapping PRESENCE check (#502). The contract declares this field non-optional (see
  // ExecutionPlan), so it is REFUSED rather than tolerated. The coverage check below is driven by the STORY text,
  // which means a plan with no mappings passed whenever the story yielded no AC ids - so whether the field was
  // required effectively depended on whether an extractor matched the story's prose. A plan that never says how
  // its acceptance criteria will be tested is not one a reviewer can meaningfully approve; that is the posture
  // #378 took for plan approval, applied to completeness.
  if (!Array.isArray(plan.acceptanceCriteriaMap)) {
    errors.push(
      plan.acceptanceCriteriaMap === undefined || plan.acceptanceCriteriaMap === null
        ? "Plan is missing acceptanceCriteriaMap: it must map each acceptance criterion to the test that covers " +
            "it, as an array of { acId, description, testFile, testCaseName }."
        : "Plan acceptanceCriteriaMap must be an array of { acId, description, testFile, testCaseName } mappings.",
    );
  } else if (plan.acceptanceCriteriaMap.length === 0) {
    errors.push(
      "Plan acceptanceCriteriaMap is empty: a plan that maps no acceptance criteria says nothing about how they " +
        "will be tested.",
    );
  }

  // 4. Acceptance Criteria mapping coverage check
  const requiredAcs = extractStoryAcceptanceCriteria(storyText);
  const mappedAcIds = new Set(
    (Array.isArray(plan.acceptanceCriteriaMap) ? plan.acceptanceCriteriaMap : []).map((m) =>
      // #857: the model can emit a numeric acId (e.g. `acId: 1`); coerce so the
      // mapping normalises instead of throwing out of the validator and aborting the run.
      String(m?.acId ?? "").toUpperCase().replace("-", ""),
    ),
  );

  for (const acId of requiredAcs) {
    if (!mappedAcIds.has(acId)) {
      errors.push(`Missing test mapping for AC: ${acId}.`);
    }
  }

  // 5. Test mapping completeness check
  if (Array.isArray(plan.acceptanceCriteriaMap)) {
    for (const mapping of plan.acceptanceCriteriaMap) {
      // #785: resolved by the plan's targetFiles, or by the repository. Anything else is a mapping the run cannot
      // honour, refused here rather than left for the DoD to discover when the criterion has nothing behind it.
      if (
        typeof mapping.testFile === "string" &&
        acTestFileUnresolvable({
          testFile: mapping.testFile,
          targetPaths: (plan.targetFiles ?? []).map((file) => file.path),
          knownFiles: context?.files ?? null,
        })
      ) {
        codes.push("ac-test-file-outside-targets");
        errors.push(
          `AC mapping '${mapping.acId || "unknown"}' names '${mapping.testFile}', which is neither in the plan's ` +
            `targetFiles nor present in the repository. Add it to targetFiles, or map the criterion to a file the ` +
            `run will write or that already exists.`,
        );
      }

      if (!mapping.testFile?.trim() || !mapping.testCaseName?.trim()) {
        errors.push(
          `AC mapping '${mapping.acId || "unknown"}' is incomplete: missing testFile or testCaseName.`,
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    codes,
  };
}

/**
 * Safely parses JSON while stripping prototype pollution vectors (__proto__, constructor, prototype).
 */
export function safeJsonParse<T = unknown>(jsonString: string): T {
  return JSON.parse(jsonString, (key, value) => {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      return undefined;
    }
    return value;
  });
}

/**
 * Adapter interface for parsing ExecutionPlans from raw LLM output.
 */
export interface PlanParser {
  parse(rawText: string): { plan: ExecutionPlan | null; error?: string };
}

/**
 * Default adapter implementation for parsing ExecutionPlan JSON from LLM text.
 * Strips markdown fences, extracts JSON object, and guards against prototype pollution.
 */
export class DefaultPlanParser implements PlanParser {
  parse(text: string): { plan: ExecutionPlan | null; error?: string } {
    try {
      let raw = (text ?? "").trim();
      if (raw.startsWith("```")) {
        raw = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
      }
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        raw = jsonMatch[0];
      }
      const plan = safeJsonParse<ExecutionPlan>(raw);
      return { plan };
    } catch (err: any) {
      return {
        plan: null,
        error: `JSON parse failed: ${err.message}`,
      };
    }
  }
}
