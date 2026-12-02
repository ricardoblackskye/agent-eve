import { defineTool } from "eve/tools";
import { z } from "zod";
import { openSandboxView, type WorkspaceReader } from "../../../lib/dark-factory/sandbox-view";

/**
 * #816 - the Tester's only way to see the revision.
 *
 * The reading LOGIC takes #790 R1's structural slice as a parameter, and the tool below is a thin binding of
 * that function to the real view. That split is what #814's third criterion asks for: the role must be
 * drivable in a test with a FAKE reader, needing neither a live sandbox nor a credential, so the assertions can
 * be about the code's structure rather than about a model's judgement.
 *
 * Read-only by construction: the slice exposes list and read and has no write path at all, so the role cannot
 * change the code it reviews even if the model tries. A refusal is returned as a RESULT, never thrown - a
 * reviewer that throws cannot report "I could not assess this", and that distinction is the whole point of its
 * fail-direction.
 */
export type RevisionRead =
  | { readable: true; workspace: string; entries: string[]; contents?: string }
  | { readable: false; reason: string; message: string };

/** Read the revision through any reader that satisfies R1's structural slice. */
export async function readRevision(
  reader: WorkspaceReader,
  input: { workspace: string; path?: string },
): Promise<RevisionRead> {
  try {
    if (!input.path) {
      const entries = await reader.files.listDirectory({ path: input.workspace });
      return { readable: true, workspace: input.workspace, entries: entries.map((e) => e.path) };
    }
    const raw: unknown = await reader.files.readFile(input.path);
    // The sandbox handle types its read as `unknown`; R1 narrows it exactly this way, and so does this.
    return {
      readable: true,
      workspace: input.workspace,
      entries: [],
      contents: typeof raw === "string" ? raw : String(raw),
    };
  } catch (error) {
    return {
      readable: false,
      reason: "unreadable",
      message: `the revision could not be read at ${input.path ?? input.workspace}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
}

export default defineTool({
  description:
    "Read the Developer's revision from the live sandbox. With no `path`, list the workspace root; with a " +
    "`path`, return that file's contents as text. Read-only: there is no way to write, execute or change " +
    "anything in the sandbox through this tool. If the sandbox cannot be reached or the path cannot be read, " +
    "the refusal is returned as a result and must be REPORTED rather than worked around.",
  inputSchema: z.object({
    runId: z.string().min(1).describe("the run whose sandbox should be read"),
    path: z
      .string()
      .optional()
      .describe("a path inside the workspace to read; omit to list the workspace root"),
  }),
  async execute({ runId, path }: { runId: string; path?: string }) {
    const view = await openSandboxView({ runId });
    if (!view.ok) {
      return { readable: false as const, reason: view.reason, message: view.message };
    }
    try {
      return await readRevision(view.session.reader, { workspace: view.session.workspace, path });
    } finally {
      // Release the VIEW, never the sandbox: the run owns it, and reaping it is the runner's business.
      await view.session.release();
    }
  },
});
