/**
 * #850 - the local development entry.
 *
 * `next dev` loads `.env.local` for the Next process. A dev host spawned beneath it does not get that file
 * loaded for itself, and Eve's CLI has no env loader of its own, so a variable that lives only in `.env.local`
 * never reaches the process that runs the agent. The visible symptom is silence rather than a failure: the
 * tracing destination is fail-open on its key, so it declares nothing and reports nothing.
 *
 * This entry closes that by loading the local environment ONCE, at the outermost process, and starting the
 * app's dev entry with it inherited - environment propagates down the process tree, so every process below
 * this one sees the same values.
 *
 * It reuses `scripts/load-env.ts` rather than reimplementing the rule, which matters twice over: that loader
 * fills in only what the shell did not already set, so an exported production value stays authoritative, and
 * it resolves the repository root from the module rather than the working directory (#540). The alternative,
 * `node --env-file=.env.local`, is rejected because it hard-fails when the file is absent - a clean clone has
 * no such file, and a missing key must change nothing.
 */

import { loadLocalEnv, localEnvDir } from "./load-env";

/**
 * Load the local environment into this process and return the names it supplied.
 *
 * The default directory is the repository root, not the working directory: a dev entry can be started from
 * anywhere, and the credentials belong to the agent repository either way.
 */
export function localDevEnv(_dir: string = localEnvDir()): string[] {
  throw new Error("not implemented");
}
