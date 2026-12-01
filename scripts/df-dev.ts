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

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadLocalEnv, localEnvDir } from "./load-env";

/** This module's own directory: `scripts/`. */
const HERE = dirname(fileURLToPath(import.meta.url));
/** The agent repository root - also the working directory the app must start in. */
const REPO_ROOT = resolve(HERE, "..");

/**
 * Load the local environment into this process and return the names it supplied.
 *
 * The default directory is the repository root, not the working directory: a dev entry can be started from
 * anywhere, and the credentials belong to the agent repository either way.
 */
export function localDevEnv(dir: string = localEnvDir()): string[] {
  return loadLocalEnv(dir);
}

/**
 * Whether this module is the process entry, rather than an import from a test.
 *
 * Without this an importing test would start a dev server; comparing the resolved paths keeps the import
 * side-effect free. Windows paths are compared case-insensitively, because the filesystem is.
 */
function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  const self = fileURLToPath(import.meta.url);
  if (process.platform === "win32") {
    return resolve(entry).toLowerCase() === resolve(self).toLowerCase();
  }
  return resolve(entry) === resolve(self);
}

/**
 * The app's dev entry: the local Next binary, or `next` from PATH in an unusual layout.
 *
 * `extra` carries the launcher's own arguments through to the dev entry, which is what a driver expects from a
 * package script: Playwright starts the app as `npm run dev -- --hostname 127.0.0.1 --port 3000`.
 */
export function devCommand(extra: string[] = []): {
  command: string;
  args: string[];
} {
  const local = join(REPO_ROOT, "node_modules", "next", "dist", "bin", "next");
  if (existsSync(local))
    return { command: process.execPath, args: [local, "dev", ...extra] };
  return { command: "next", args: ["dev", ...extra] };
}

function main(): void {
  const supplied = localDevEnv();
  if (supplied.length > 0) {
    process.stdout.write(
      `[df-dev] ${supplied.length} variable(s) supplied from .env.local/.env` +
        "\n",
    );
    const tracing = supplied.filter((name) => name.startsWith("LANGSMITH_"));
    if (tracing.length > 0) {
      // Names only, never values: this is the line that makes a silent tracing setup visible.
      process.stdout.write(
        `[df-dev] tracing environment: ${tracing.join(", ")}\n`,
      );
    }
  }

  const { command, args } = devCommand(process.argv.slice(2));
  const child = spawn(command, args, {
    cwd: REPO_ROOT,
    // The whole point of this entry: every process below inherits the loaded environment.
    env: process.env,
    stdio: "inherit",
    // Only needed for the PATH fallback, where `next` is a .cmd shim on Windows.
    shell: command === "next",
  });

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      child.kill(signal);
    });
  }

  child.on("exit", (code, signal) => {
    process.exit(code ?? (signal === null ? 0 : 1));
  });
}

if (isDirectRun()) {
  main();
}
