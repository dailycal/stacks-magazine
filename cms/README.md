# Stacks CMS

A visual editor for [Stacks](https://stacksmagazine.org/): editors add and edit issues, articles, cartoons, the masthead, the sections, the navigation and redirects in the browser, and the CMS commits their changes to this repo as them. The site then rebuilds as it does for any other push to `main`.

It's served at **[cms.stacksmagazine.org](https://cms.stacksmagazine.org)**, behind Cloudflare Access.

The CMS is a static single-page app, with no server and no storage of its own:
- It reads the repo straight from the GitHub API.
- It keeps each editor's unpushed work in their own browser.
- It commits through the GitHub API with each editor's own GitHub token.

It's a separate project from the site, with its own `package.json`, its own Worker (`stacks-cms`, see [`wrangler.jsonc`](wrangler.jsonc)) and its own CI workflow ([`../.github/workflows/cms-ci.yml`](../.github/workflows/cms-ci.yml)). The site never references it.

## How it works

1. An editor opens cms.stacksmagazine.org. Cloudflare Access checks their Daily Cal email before the CMS loads at all.
2. They sign in by pasting a GitHub token (see [Signing in](#signing-in)).
3. They edit content. **Save** stores the change as a draft in their browser (IndexedDB), so it survives reloads, but nobody else sees it.
4. While drafts exist, a bar at the bottom says **Unpushed changes**.
   - **Push** lists every file that will be added, modified or deleted and suggests a commit message. Click a file to see what changed: a diff for text, before and after for images. It then commits everything to `main` as one commit, `[cms] <message>`, authored by the editor.
   - **Discard** throws the drafts away.
5. The push triggers the site's deploy (Cloudflare Workers Builds), and the site updates a few minutes later.

Before pushing, the CMS runs the same content checks as the site's build (`src/repo/validate.ts`). If the changes would fail the build, the push is blocked and the problems are listed. For example, a new issue has to have at least one article, because the homepage needs the newest issue to have articles. If someone else changed one of the same files on GitHub in the meantime, the push is refused and names those files, instead of overwriting their work.

## Signing in

Each editor creates their own GitHub personal access token that can write to `dailycal/stacks-magazine`, and pastes it into the CMS. The sign-in screen links to GitHub's token form with most fields filled in.

- **Fine-grained token (recommended):** resource owner `dailycal`, **Only select repositories** → `stacks-magazine`, **Contents: Read and write**. Metadata (read) is added automatically. Nothing else is needed. If the dailycal org requires approval for fine-grained tokens, an org owner has to approve it, and until then it can only read.
- **[Classic token](https://github.com/settings/tokens/new?description=Stacks+CMS&scopes=public_repo) with the `public_repo` scope:** for editors who are outside collaborators on the repo rather than dailycal members, so `dailycal` isn't listed as a resource owner. GitHub doesn't let outside collaborators use fine-grained tokens for org repos. The sign-in screen doesn't mention this option, but accepts these tokens.

Each editor also needs write access to the repo on GitHub, as a collaborator or through a team. The CMS checks this when they sign in and explains what's missing.

The token is kept in the browser's `localStorage` and only ever sent to `api.github.com` (the page's Content-Security-Policy, in [`public/_headers`](public/_headers), allows no other destination). **Sign out** forgets it in that browser. To revoke it everywhere, delete it in GitHub's settings. Unpushed drafts stay in the browser across sign-outs.

## Deploying

Pushes to `main` deploy through **Cloudflare Workers Builds**, the same way the site does, but from a second Worker. This is set up once, in the Cloudflare account that has `stacksmagazine.org`. [`wrangler.jsonc`](wrangler.jsonc) already sets the Worker's name and its custom domain, and turns off its `*.workers.dev` address and preview URLs, so the CMS can only be reached through the domain Access protects.

`cms/` has to be on `main` first, since that's the branch the Worker builds.

**1. Protect the domain.** Do this before the first deploy, so the CMS is never public. In **Zero Trust → Access → Applications → Add an application → Self-hosted**, set:
- **Domain:** `cms.stacksmagazine.org`, the whole hostname, with no path.
- **Policy:** Allow, with an *Include* rule of *Emails ending in* `@dailycal.org`.
- **Login method:** one that editors can use, such as One-time PIN, which emails them a code. Newer Zero Trust accounts only have Cloudflare login until another is added. Don't add One-time PIN as an *Include* rule in the policy: that lets in anyone who uses it.

**2. Create the Worker.** In **Workers & Pages → Create → Import a repository**, choose `dailycal/stacks-magazine`, then set:

| Setting | Value |
|---|---|
| Project name | `stacks-cms` (has to match `wrangler.jsonc`) |
| Production branch | `main` |
| Root directory | `cms` |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Builds for non-production branches | Off |
| Build watch paths, include | `cms/*`, `src/styles/*`, `src/components/*`, `src/assets/fonts/*` |

- The watch paths are there because the CMS's build pulls in the site's article styles and fonts (see [Matching the site](#matching-the-site)). It rebuilds when those change, but not on every content push.
- Don't set any `VITE_GITHUB_*` variables. Without them, the CMS uses `dailycal/stacks-magazine` and `main`.
- The first deploy creates the DNS record for `cms.stacksmagazine.org`.

**3. Keep CMS changes from redeploying the site.** In the site's Worker (`stacks-magazine`), under **Settings → Build → Build watch paths**, add `cms/*` to the **exclude** list.

**4. Check it.**
- Open cms.stacksmagazine.org in a private window. Cloudflare's login should appear before anything from the CMS does.
- Sign in, paste a GitHub token and push a small edit. It should show up on `main` as a `[cms]` commit, and the site should redeploy.

**5. Add editors.** Each one needs a Daily Cal email, write access to the repo on GitHub, and their own token (see [Signing in](#signing-in)).

## Development

**Requirements:** Node >=22.12.0.

```bash
cd cms
npm install
npm run dev        # dev server with hot reload at http://localhost:5173/
npm test           # unit tests (vitest)
npm run typecheck  # TypeScript
npm run build      # production build to cms/dist/
npm run preview    # build, then serve dist/ with wrangler dev at http://localhost:8787/, as it's served in production
```

Locally there's no Cloudflare Access, so the CMS goes straight to the sign-in screen. Signing in locally works the same way, and **a push from a local CMS commits to the real repo**.

**To test safely against a fork**, create `cms/.env.local` (gitignored) with:

```bash
VITE_GITHUB_OWNER=your-username
VITE_GITHUB_REPO=stacks-magazine
VITE_GITHUB_BRANCH=main
```

then restart `npm run dev` (or rebuild). The sign-in screen, the push dialog and the sidebar all name the repo the CMS is connected to.

### Matching the site

The rich text editor shows an article the way the site renders it, by using the site's own CSS. At build time, [`vite/site-styles.ts`](vite/site-styles.ts) reads these straight from the site's source in this repo:
- `src/styles/global.css` and `article.css`;
- the `<style>` blocks of `src/components/ArticleImage.astro`, `ArchiveClip.astro` and `HorizontalSeparator.astro`.

It scopes them all under `.site-preview`, so they can't restyle the CMS itself. The editor then renders the same markup and class names as `src/components/ArticlePage.astro` and those components (see `src/editor/views.tsx` and `src/pages/ArticleEditor.tsx`).

So a change to those styles shows up in the CMS on its next build. If you change the markup or class names of those components, or add a new article component, update the editor's views to match.

### Keeping the CMS in sync with the site

The CMS reads all content live from the repo, including the masthead and section list. What it has to know in advance is the site's content rules. If any of these change on the site, change the CMS to match:

| On the site | In the CMS |
|---|---|
| Where content and images live, file naming, slugs (README, `src/lib/issues.ts`, `src/lib/cartoons.ts`) | `src/repo/paths.ts`, `src/lib/content.ts` |
| Article frontmatter fields (`src/content.config.ts`) | `src/repo/types.ts`, `src/repo/frontmatter.ts`, the article editor's sidebar |
| `issues.json`'s schema (`src/lib/issues.ts`) | `src/repo/types.ts`, `src/lib/content.ts`, the issue editor |
| The masthead's shape (`src/config/masthead.ts`) | `src/repo/types.ts`, `src/repo/masthead.ts`, the Masthead page |
| The sections' fields (`src/config/sections.ts`), and which ones the site's code refers to by name (`src/components/ArticlePage.astro`) | `src/repo/types.ts`, `src/repo/sections.ts`, the Sections page |
| The top bar's links (`src/config/navigation.ts`), and how much room it has (`src/styles/page-layout.css`) | `src/repo/types.ts`, `src/repo/navigation.ts`, the Navigation page |
| Page URLs (`src/pages/`) | `src/repo/pages.ts` |
| What fails the build | `src/repo/validate.ts` |
| Article components and their props | `src/repo/mdx.ts`, `src/editor/` |
| The image optimization settings (`src/pages/editors/image-optimization.astro`) | `src/lib/images.ts` |

`tests/site-content.test.ts` helps here. It opens and re-saves every real article through the editor, checking that nothing is lost, and runs the pre-push checks on the real content. The CMS workflow runs it whenever content changes, so a new convention the CMS doesn't understand shows up as a failed check.

### Layout

```
src/
  main.tsx           sign-in and routes
  repo/              the repo's conventions, with no browser dependencies (unit-tested)
    paths.ts           where content lives; repo paths <-> paths written in content files
    types.ts           content models (articles, issues, cartoons, masthead, sections, navigation)
    frontmatter.ts     article frontmatter read/write, in house style
    mdx.ts             MDX <-> rich text document conversion
    config-file.ts     reading and editing data in src/config/*.ts (Babel, no code is run)
    sections.ts        reading and editing src/config/sections.ts, keeping its comments
    masthead.ts        reading and editing src/config/masthead.ts, keeping its comments
    navigation.ts      reading, editing and checking src/config/navigation.ts, keeping its comments
    pages.ts           the site's page URLs
    redirects.ts       reading, editing and checking public/_redirects, keeping its comments
    changes.ts         change log and default commit messages
    validate.ts        the site build's content checks, run before pushing
  lib/
    auth.ts            GitHub token sign-in
    github.ts          GitHub REST client, bound to the configured repo
    repo.ts            repo snapshots (cached in IndexedDB) and image previews
    workspace.ts       the repo as the editor sees it: snapshot + drafts overlay
    content.ts         saving/deleting articles, issues, cartoons, the masthead, sections, navigation, redirects as file changes
    push.ts            one atomic commit, conflict checks, writable-path allowlist
    diff.ts            line diffs for the push dialog
    images.ts          in-browser image optimization (same as the site's tool)
    uploads.ts         uploaded images before they're saved
    storage.ts         IndexedDB storage for drafts and the snapshot cache
    time.ts            Pacific time for print sale end times
  pages/             list and editor pages
  editor/            rich text editor (TipTap) and code editor (CodeMirror)
  components/        layout, push bar, dialogs, form fields, image picker
vite/site-styles.ts  pulls the site's article CSS into the build
tests/               vitest unit tests
```

The core idea is in `src/lib/workspace.ts`. The browser holds a snapshot of the repo's editable files plus a list of draft file operations: write text, write an upload, copy an existing file, delete. Everything the app shows is the snapshot with the drafts applied. Saving an article, issue, cartoon, the masthead, the sections, the navigation or the redirects (`src/lib/content.ts`) is just a set of those file operations, and pushing turns them into one commit (`src/lib/push.ts`).

`src/repo/mdx.ts` is what lets the Rich Text and Code tabs agree:
- Both directions go through the same MDX parser (remark-mdx).
- Components the editor doesn't model are kept verbatim, as gray **MDX** blocks.
- Images are written as `import imageN from "../../assets/images/..."` plus `src={imageN}`, the way articles in the repo are written by hand.

## Using the CMS

- **Issues:** every issue with its cover, name and date. **New issue** asks for the name, month/year, cover image and cover artist.
  - **PDF URL:** optional. Make the PDF with `npm run optimize-pdf` and upload it to R2 first; see the site's README.
  - **Print sale:** optional. Payment link, price, highlight color, and the end time in Pacific time, which is saved with the right UTC offset.
  - Changing an existing issue's date moves all of its articles and images to the new date's folders, and rewrites their `issue` fields and image paths.
  - An issue can only be deleted once it has no articles.
- **Articles:** every article, newest first, 50 per page, searchable and filterable by issue. The editor shows the article as the site renders it, with the headline and subheadline editable in place, and the rest of the frontmatter on the right. The body has two tabs:
  - **Rich Text Editor:** bold, italic, underline (written as `<u>…</u>`), headings, links, lists and quotes, plus the magazine's components:
    - **Image** (`<ArticleImage>`): one image, or a group with columns, a caption and the `featured` option.
    - **Archive clip** (`<ArchiveClip>`): date, clippings and a rich-text caption.
    - **Separator** (`<HorizontalSeparator>`).

    Anything else in an article's MDX shows as a gray **MDX** block, kept exactly as written and editable as source.
  - **Custom placement:** an article with `customPlacement: true` has its own page in the site's code, which finds it by its path. The editor warns that the preview won't match, and doesn't let its slug, issue or publish date change, or let it be deleted. Its issue's date can't change either, and the issue's page lists the articles that lock it. `customPlacement` is shown as a checkbox that can't be changed here, since the build fails if the page file is missing.
  - **Code Editor:** the article's full `.mdx` file, frontmatter included. Edits here are parsed back when switching tabs, and an MDX syntax error is reported instead of being saved.

  Choosing **No issue** files the article under `no-issue/` with its date at the start of the file name, as the site requires. Changing the issue, slug or (for no-issue articles) the date moves the article and its image folder.
- **Cartoons:** title, slug, cartoonist, date and image. The JSON file and image are named after the slug.
- **Config → Masthead:** the roles on the About page and who holds them, with an optional link per person. Saving changes only what was edited in `src/config/masthead.ts`, so its comments stay. The masthead's own sections and their headings aren't editable.
- **Config → Sections:** the magazine's sections: name, description, whether each is on the homepage, and their order (which every table of contents follows).
  - Renaming a section updates every article in it. "From the Stacks", "Photo Essays" and "Editorial Cartoons" can't be renamed, because the site's code refers to them.
  - A section's slug is set when it's added and can't change afterwards, so its links keep working.
  - A section can only be removed once it has no articles and isn't in the navigation.
- **Config → Navigation:** the links in the site's top bar, on each side of the logo, and in its mobile menu. Each is a section, another link, or a dropdown of them.
  - Sections go by their names, so renaming one updates the navigation. A new section isn't added to it automatically.
  - A dropdown with a URL is a link that opens on hover; without one it opens when clicked.
  - The page warns when a side probably won't fit beside the logo on small desktop screens.
  - A link directly in the bar can have a GIF, which plays when it's hovered over and when the mobile menu opens. It's a link to a file already on the site (in the repo's `public/` folder) or on another site; the CMS doesn't upload it.
- **Config → Redirects:** old paths and where they lead, from `public/_redirects`. Each is permanent (301) unless **Permanent** is unchecked (302).
  - The file's comments are the group names. Its opening comment isn't shown, and lines that aren't edited stay exactly as they are.
  - Redirects with a `*` or `:placeholder` are kept below all the others, since Cloudflare needs them last. If one is added to an earlier group, it's saved in a "Wildcard redirects" group at the end.
  - A page path is redirected both with and without its trailing slash, which is two lines in the file.
  - Changing the URL of a published article, issue or cartoon adds its redirect automatically, under "Moved in the CMS". Existing redirects to the old URL are pointed at the new one.
  - Redirects that loop, repeat a path or would hide an existing page can't be saved or pushed.

Uploaded images are optimized in the browser before they're saved, using the same settings as the site's [image optimization tool](https://stacksmagazine.org/editors/image-optimization): long edge at most 2560px, mozjpeg quality 85 with 4:4:4 color. HEIC photos from iPhones only open in Safari. SVGs are kept as they are.

The rest of the site's code and configuration isn't editable in the CMS.
