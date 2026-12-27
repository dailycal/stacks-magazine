/**
 * The one repository and branch this CMS reads from and commits to.
 *
 * Defaults to the real site. To test against a fork without touching it, set
 * VITE_GITHUB_OWNER / VITE_GITHUB_REPO / VITE_GITHUB_BRANCH in cms/.env.local
 * (see README.md), which Vite reads at dev and build time.
 */
export const repoConfig = {
  owner: import.meta.env.VITE_GITHUB_OWNER || "dailycal",
  name: import.meta.env.VITE_GITHUB_REPO || "stacks-magazine",
  branch: import.meta.env.VITE_GITHUB_BRANCH || "main",
};

/** "dailycal/stacks-magazine" */
export const repoFullName = `${repoConfig.owner}/${repoConfig.name}`;

/** The repo's page on GitHub. */
export const repoUrl = `https://github.com/${repoFullName}`;

/** The live site, for "view on site" links. */
export const SITE_URL = "https://stacksmagazine.org";
