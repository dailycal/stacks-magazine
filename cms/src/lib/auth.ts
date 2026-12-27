/**
 * Signing in: each editor creates their own GitHub personal access token that
 * can write to the stacks-magazine repo, and pastes it into the CMS. It's
 * kept in this browser's localStorage and sent only to api.github.com, so
 * every commit is made as that editor. There's no CMS server and no shared
 * credential: what a token can do is exactly what its owner allowed when
 * creating it on GitHub.
 *
 * (Cloudflare Access, in front of the whole CMS hostname, decides who can open
 * the CMS at all; the token decides what they can do on GitHub.)
 */
import { repoConfig, repoFullName } from "./config";
import { GitHubClient, GitHubError } from "./github";

const TOKEN_KEY = "stacks-cms:github-token";

/** The signed-in editor. */
export interface User {
  login: string;
  name: string | null;
  avatarUrl: string;
}

/** A verified token and who it belongs to. */
export interface Session {
  token: string;
  user: User;
  github: GitHubClient;
}

/** A sign-in failure to show the editor (bad token, no access, ...). */
export class AuthError extends Error {}

const TOKEN_DESCRIPTION = `Lets the Stacks CMS (cms.stacksmagazine.org) read and commit to ${repoFullName}.`;

/**
 * GitHub's "new fine-grained token" page, pre-filled: owned by the repo's
 * organization, with Contents read & write (Metadata read comes with it). The
 * editor still has to pick the repository under "Repository access".
 */
export const FINE_GRAINED_TOKEN_URL =
  "https://github.com/settings/personal-access-tokens/new?" +
  new URLSearchParams({
    name: "Stacks CMS",
    description: TOKEN_DESCRIPTION,
    target_name: repoConfig.owner,
    expires_in: "366",
    contents: "write",
  }).toString();

/**
 * GitHub's "new classic token" page, pre-filled with the public_repo scope
 * (enough for a public repo). For editors who are outside collaborators on the
 * repo rather than members of its organization, who can't use fine-grained
 * tokens for it.
 */
export const CLASSIC_TOKEN_URL =
  "https://github.com/settings/tokens/new?" +
  new URLSearchParams({ description: "Stacks CMS", scopes: "public_repo" }).toString();

/** The stored token, or null if not signed in. */
export function storedToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/** Forgets the stored token (drafts stay in the browser). */
export function signOut() {
  localStorage.removeItem(TOKEN_KEY);
}

/**
 * Checks a token: that GitHub accepts it, and that its owner can push to the
 * repo. Doesn't store it.
 * @throws AuthError with an explanation if it can't be used.
 */
export async function verifyToken(token: string): Promise<Session> {
  const github = new GitHubClient(token);

  let user: User;
  let scopes: string[] | null;
  try {
    const result = await github.getUser();
    user = { login: result.user.login, name: result.user.name, avatarUrl: result.user.avatar_url };
    scopes = result.scopes;
  } catch (error) {
    if (error instanceof GitHubError && error.status === 401) {
      throw new AuthError("GitHub didn't accept this token. It may have been mistyped, expired, or been deleted.");
    }
    throw error;
  }

  // A classic token needs a repo scope to write (fine-grained tokens have no scopes).
  if (scopes !== null && !scopes.includes("repo") && !scopes.includes("public_repo")) {
    throw new AuthError(
      `This classic token doesn't have the "public_repo" (or "repo") scope, so it can't commit to ${repoFullName}. ` +
        "Create a new token with that scope checked.",
    );
  }

  try {
    const permissions = await github.getRepoPermissions();
    if (!permissions.push) {
      throw new AuthError(`@${user.login} doesn't have write access to ${repoFullName}. Ask an editor with admin access to add you.`);
    }
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) {
      throw new AuthError(`This token can't see ${repoFullName}. Make sure it was created with access to that repository.`);
    }
    throw error;
  }

  return { token, user, github };
}

/**
 * Verifies and stores a token.
 * @throws AuthError if it can't be used.
 */
export async function signIn(token: string): Promise<Session> {
  const session = await verifyToken(token.trim());
  localStorage.setItem(TOKEN_KEY, session.token);
  return session;
}

/**
 * Explains a GitHub error from pushing, which most often means the token can
 * read the repo but not write to it.
 */
export function explainWriteError(error: unknown): string {
  if (!(error instanceof GitHubError)) return (error as Error).message;
  if (error.status === 401) return "GitHub no longer accepts your token (it may have expired). Sign out and sign in with a new one.";
  if (error.status === 403 || error.status === 404) {
    return (
      `GitHub refused to let your token write to ${repoFullName} (${error.githubMessage}). ` +
      `Check that the token has "Contents: Read and write" access to ${repoConfig.name}, and if it's a fine-grained ` +
      `token, that ${repoConfig.owner} has approved it (pending tokens can only read). ` +
      "Then sign out and sign in again with a working token."
    );
  }
  return error.message;
}
