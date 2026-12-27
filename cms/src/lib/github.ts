/**
 * A minimal GitHub REST client for the browser, authenticated with the
 * editor's own token (see auth.ts). It's bound to the repository in config.ts:
 * none of its repo methods take a repository argument.
 *
 * api.github.com allows cross-origin requests, so the CMS talks to GitHub
 * directly, with no server of its own in between.
 */
import { repoConfig, repoUrl } from "./config";

const API = "https://api.github.com";

/** An error response from the GitHub API. */
export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
    // GitHub's own message, without the request details.
    readonly githubMessage: string,
  ) {
    super(message);
  }
}

/** One entry of a git tree. */
export interface TreeEntry {
  path: string;
  mode: string;
  type: "blob" | "tree" | "commit";
  sha: string;
  size?: number;
}

/** An entry for createTree: sha null deletes the path. */
export interface NewTreeEntry {
  path: string;
  mode: "100644";
  type: "blob";
  sha: string | null;
}

/** The authenticated user, from GET /user. */
export interface GitHubUser {
  login: string;
  name: string | null;
  avatar_url: string;
}

/** Base64 of binary data (for blob uploads). */
async function toBase64(data: Blob): Promise<string> {
  const bytes = new Uint8Array(await data.arrayBuffer());
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export class GitHubClient {
  constructor(private readonly token: string) {}

  /** "/repos/<owner>/<repo>": the only repository path this client builds. */
  private get repoPath() {
    return `/repos/${encodeURIComponent(repoConfig.owner)}/${encodeURIComponent(repoConfig.name)}`;
  }

  /**
   * Makes an API request.
   * @param method HTTP method.
   * @param path API path, starting with "/".
   * @param body JSON body, if any.
   * @param accept Accept header (defaults to JSON).
   * @throws GitHubError on a non-2xx response.
   */
  async request(method: string, path: string, body?: unknown, accept = "application/vnd.github+json"): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(`${API}${path}`, {
        method,
        headers: {
          Accept: accept,
          Authorization: `Bearer ${this.token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        // Blob and tree shas name immutable content, but refs and repo info
        // change: never serve those from the HTTP cache.
        cache: "no-store",
      });
    } catch {
      throw new GitHubError(0, "Couldn't reach GitHub. Check your internet connection and try again.", "network error");
    }

    if (!response.ok) {
      let message = response.statusText;
      try {
        message = ((await response.json()) as { message?: string }).message ?? message;
      } catch {
        // Not JSON; keep the status text.
      }
      throw new GitHubError(response.status, `GitHub API ${method} ${path}: ${response.status} ${message}`, message);
    }
    return response;
  }

  private async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    return (await (await this.request(method, path, body)).json()) as T;
  }

  /** The authenticated user, and the token's classic OAuth scopes (null for fine-grained tokens). */
  async getUser(): Promise<{ user: GitHubUser; scopes: string[] | null }> {
    const response = await this.request("GET", "/user");
    const header = response.headers.get("X-OAuth-Scopes");
    return {
      user: (await response.json()) as GitHubUser,
      scopes: header === null ? null : header.split(",").map((scope) => scope.trim()).filter(Boolean),
    };
  }

  /**
   * The user's permissions on the repo. Throws a 404 GitHubError if the token
   * can't see it.
   */
  async getRepoPermissions(): Promise<{ pull: boolean; push: boolean; admin: boolean }> {
    const repo = await this.json<{ permissions?: { pull: boolean; push: boolean; admin: boolean } }>("GET", this.repoPath);
    return repo.permissions ?? { pull: true, push: false, admin: false };
  }

  /** The branch's head commit and its tree. */
  async getBranchHead(): Promise<{ commitSha: string; treeSha: string }> {
    const ref = await this.json<{ object: { sha: string } }>(
      "GET",
      `${this.repoPath}/git/ref/heads/${encodeURIComponent(repoConfig.branch)}`,
    );
    const commit = await this.json<{ tree: { sha: string } }>("GET", `${this.repoPath}/git/commits/${ref.object.sha}`);
    return { commitSha: ref.object.sha, treeSha: commit.tree.sha };
  }

  /**
   * Lists every file in a tree, recursively.
   * @param treeSha The tree's sha.
   * @throws If GitHub truncated the listing (repo too large for one request).
   */
  async getTreeRecursive(treeSha: string): Promise<TreeEntry[]> {
    const tree = await this.json<{ tree: TreeEntry[]; truncated: boolean }>(
      "GET",
      `${this.repoPath}/git/trees/${treeSha}?recursive=1`,
    );
    if (tree.truncated) throw new Error("The repository tree is too large to list in one request.");
    return tree.tree;
  }

  /** A blob's raw contents. */
  async getBlob(sha: string): Promise<ArrayBuffer> {
    const response = await this.request("GET", `${this.repoPath}/git/blobs/${sha}`, undefined, "application/vnd.github.raw+json");
    return response.arrayBuffer();
  }

  /** Uploads a blob, returning its sha. */
  async createBlob(content: Blob): Promise<string> {
    const blob = await this.json<{ sha: string }>("POST", `${this.repoPath}/git/blobs`, {
      content: await toBase64(content),
      encoding: "base64",
    });
    return blob.sha;
  }

  /** Creates a tree from a base tree plus changes, returning its sha. */
  async createTree(baseTreeSha: string, entries: NewTreeEntry[]): Promise<string> {
    const tree = await this.json<{ sha: string }>("POST", `${this.repoPath}/git/trees`, {
      base_tree: baseTreeSha,
      tree: entries,
    });
    return tree.sha;
  }

  /**
   * Creates a commit. The author/committer default to the token's user, so the
   * commit is attributed to the editor who pushed it.
   */
  async createCommit(message: string, treeSha: string, parentSha: string): Promise<string> {
    const commit = await this.json<{ sha: string }>("POST", `${this.repoPath}/git/commits`, {
      message,
      tree: treeSha,
      parents: [parentSha],
    });
    return commit.sha;
  }

  /**
   * Moves the branch to a commit. Not forced: GitHub rejects it (422) if the
   * branch moved since the commit's parent, so nobody's work is overwritten.
   */
  async updateBranch(commitSha: string): Promise<void> {
    await this.request("PATCH", `${this.repoPath}/git/refs/heads/${encodeURIComponent(repoConfig.branch)}`, {
      sha: commitSha,
      force: false,
    });
  }

  /** The web URL of a commit. */
  static commitUrl(sha: string): string {
    return `${repoUrl}/commit/${sha}`;
  }
}
