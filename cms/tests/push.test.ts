/**
 * Tests for pushing (src/lib/push.ts) against a fake GitHub client.
 */
import { describe, expect, it } from "vitest";
import { ConflictError, pushChanges, validatePush, type PushFileOp } from "../src/lib/push";
import { GitHubError, type GitHubClient } from "../src/lib/github";

/** A fake client whose branch holds `files` (path -> sha). */
function fakeGitHub(files: Record<string, string>, options: { moveBranchOnce?: boolean } = {}) {
  const calls: string[] = [];
  let moved = !options.moveBranchOnce;
  const client = {
    getBranchHead: async () => ({ commitSha: "head", treeSha: "tree" }),
    getTreeRecursive: async () => Object.entries(files).map(([path, sha]) => ({ path, sha, type: "blob", mode: "100644" })),
    createBlob: async () => (calls.push("blob"), "new-blob"),
    createTree: async (_base: string, entries: unknown[]) => (calls.push(`tree:${JSON.stringify(entries)}`), "new-tree"),
    createCommit: async (message: string) => (calls.push(`commit:${message}`), "new-commit"),
    updateBranch: async () => {
      if (!moved) {
        moved = true;
        throw new GitHubError(422, "moved", "Update is not a fast forward");
      }
      calls.push("ref");
    },
  };
  return { client: client as unknown as GitHubClient, calls };
}

const write = (path: string, baseSha: string | null): PushFileOp => ({ op: "text", path, baseSha, text: "x" });

describe("pushChanges", () => {
  it("commits every change as one prefixed commit", async () => {
    const { client, calls } = fakeGitHub({ "src/content/a.mdx": "s1", "src/assets/images/x.jpg": "s2" });
    const result = await pushChanges(client, "Edited a", [
      write("src/content/a.mdx", "s1"),
      { op: "delete", path: "src/assets/images/x.jpg", baseSha: "s2" },
      { op: "copy", path: "src/assets/images/y.jpg", baseSha: null, sha: "s2" },
    ]);
    expect(result.commitSha).toBe("new-commit");
    expect(calls).toContain("commit:[cms] Edited a");
    const tree = JSON.parse(calls.find((call) => call.startsWith("tree:"))!.slice(5));
    expect(tree).toEqual([
      { path: "src/content/a.mdx", mode: "100644", type: "blob", sha: "new-blob" },
      { path: "src/assets/images/x.jpg", mode: "100644", type: "blob", sha: null },
      { path: "src/assets/images/y.jpg", mode: "100644", type: "blob", sha: "s2" },
    ]);
    expect(calls[calls.length - 1]).toBe("ref");
  });

  it("refuses to overwrite files changed on GitHub meanwhile", async () => {
    const { client, calls } = fakeGitHub({ "src/content/a.mdx": "changed" });
    await expect(pushChanges(client, "m", [write("src/content/a.mdx", "s1")])).rejects.toBeInstanceOf(ConflictError);
    expect(calls).toEqual([]);
  });

  it("retries when the branch moves during the push", async () => {
    const { client, calls } = fakeGitHub({ "src/content/a.mdx": "s1" }, { moveBranchOnce: true });
    await pushChanges(client, "m", [write("src/content/a.mdx", "s1")]);
    expect(calls.filter((call) => call.startsWith("commit:"))).toHaveLength(2);
    expect(calls.filter((call) => call === "blob")).toHaveLength(1);
  });
});

describe("validatePush", () => {
  it("only writes content, images, the masthead and the sections", () => {
    expect(() => validatePush("m", [write(".github/workflows/ci.yml", null)])).toThrow(/can't write/);
    expect(() => validatePush("m", [write("src/pages/index.astro", null)])).toThrow(/can't write/);
    expect(() => validatePush("m", [write("src/content/../config/x.json", null)])).toThrow(/can't write/);
    expect(() => validatePush("m", [write("src/config/other.ts", "s")])).toThrow(/can't write/);
    expect(() => validatePush("m", [write("src/content/issues.json", "s")])).not.toThrow();
    expect(() => validatePush("m", [write("src/config/masthead.ts", "s"), write("src/config/sections.ts", "s"), write("src/config/navigation.ts", "s"), write("public/_redirects", "s")])).not.toThrow();
  });
});
