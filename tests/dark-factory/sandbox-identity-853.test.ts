import { describe, it, expect } from "vitest";
import {
  checkSandboxCommitIdentity,
  commitIdentityGaps,
  missingIdentityFields,
  parseCommitIdentity,
  SANDBOX_GIT_IDENTITY,
} from "../../agent/lib/dark-factory/sandbox-identity";

// #853: the isolated path commits INSIDE the sandbox. Nothing sets an identity there, so the
// commit fails with exit 128 after the whole coding loop. The image must carry the identity and
// the runner must refuse to start coding without it.

describe("missingIdentityFields (#853)", () => {
  it("reports nothing when both name and email are set", () => {
    expect(missingIdentityFields("Dark Factory", "df@example.com")).toEqual([]);
  });

  it("reports the name when it is absent", () => {
    expect(missingIdentityFields("", "df@example.com")).toEqual(["user.name"]);
    expect(missingIdentityFields(undefined, "df@example.com")).toEqual(["user.name"]);
  });

  it("reports the email when it is absent or blank", () => {
    expect(missingIdentityFields("Dark Factory", "")).toEqual(["user.email"]);
    expect(missingIdentityFields("Dark Factory", "   ")).toEqual(["user.email"]);
  });

  it("reports both when neither is set", () => {
    expect(missingIdentityFields("", "")).toEqual(["user.name", "user.email"]);
  });
});

describe("parseCommitIdentity (#853)", () => {
  it("parses author and committer from a NUL-separated git log line", () => {
    const out = "Dark Factory\u0000df@example.com\u0000Dark Factory\u0000df@example.com\n";
    expect(parseCommitIdentity(out)).toEqual({
      author: { name: "Dark Factory", email: "df@example.com" },
      committer: { name: "Dark Factory", email: "df@example.com" },
    });
  });

  it("keeps a name with spaces intact", () => {
    const out = "Dark Factory Bot\u0000df@example.com\u0000CI Bot\u0000ci@example.com";
    expect(parseCommitIdentity(out)?.author.name).toBe("Dark Factory Bot");
    expect(parseCommitIdentity(out)?.committer.name).toBe("CI Bot");
  });

  it("returns null when fewer than four fields are present", () => {
    expect(parseCommitIdentity("only one field")).toBeNull();
    expect(parseCommitIdentity("a\u0000b\u0000c")).toBeNull();
  });
});

describe("commitIdentityGaps (#853)", () => {
  it("reports no gaps for a complete identity", () => {
    expect(
      commitIdentityGaps({
        author: { name: "A", email: "a@example.com" },
        committer: { name: "C", email: "c@example.com" },
      }),
    ).toEqual([]);
  });

  it("reports each empty field by role", () => {
    expect(
      commitIdentityGaps({
        author: { name: "A", email: "" },
        committer: { name: "", email: "c@example.com" },
      }),
    ).toEqual(["author email", "committer name"]);
  });
});

describe("checkSandboxCommitIdentity (#853)", () => {
  const image = "df-sandbox-webfeedpoc:6";

  function runGitWith(values: Record<string, string | null>) {
    return async (args: string[]) => {
      const key = args[args.length - 1];
      const value = values[key] ?? null;
      return value === null
        ? { exitCode: 1, output: "" }
        : { exitCode: 0, output: value };
    };
  }

  it("passes when the image carries both name and email", async () => {
    const result = await checkSandboxCommitIdentity({
      runGit: runGitWith({ "user.name": SANDBOX_GIT_IDENTITY.name, "user.email": SANDBOX_GIT_IDENTITY.email }),
      workspaceDir: "/workspace",
      image,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.identity.email).toBe(SANDBOX_GIT_IDENTITY.email);
  });

  it("refuses when the image has no identity, naming the image and the missing fields", async () => {
    const result = await checkSandboxCommitIdentity({
      runGit: runGitWith({ "user.name": null, "user.email": null }),
      workspaceDir: "/workspace",
      image,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.missing).toEqual(["user.name", "user.email"]);
      expect(result.error).toContain(image);
      expect(result.error).toContain("user.name");
      expect(result.error).toContain("user.email");
      expect(result.error).toContain("scripts/sandbox-image/README.md");
      expect(result.error).toContain("#853");
    }
  });

  it("refuses when only the email is missing", async () => {
    const result = await checkSandboxCommitIdentity({
      runGit: runGitWith({ "user.name": "Dark Factory", "user.email": null }),
      workspaceDir: "/workspace",
      image,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.missing).toEqual(["user.email"]);
  });
});
