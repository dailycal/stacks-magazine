# Stacks Magazine

Source for [Stacks](https://stacksmagazine.org/), The Daily Californian's magazine.

## Install, build, deploy

**Requirements:** Node >=22.12.0.

```bash
npm install     # install dependencies
npm run dev     # start the dev server at http://localhost:4321/
npm run build   # build the static site to dist/
npm run preview # serve the built dist/ locally, to check the real production output
```

Always `npm run build` before pushing, because the build will fail on content formatting issues (e.g. a bad issue date).

**Deploying** is automatic: every push to `main` is built by Cloudflare Workers Builds, which runs `npm run build` and then `npx wrangler deploy` to publish `dist/` as static assets (configured in [`wrangler.jsonc`](wrangler.jsonc)). Separately, [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs `npm run build` on every push to `main` and every pull request (except ones that only touch the CMS in `cms/`), so a build error shows up as a failed check on GitHub.

Previously, this site was served from `https://dailycal.github.io/stacks-magazine/`. Because of that, `astro.config.mjs`'s `site`/`base` were configured to point to this domain and this subpath. They are changed to the real address/path now that this is in production, but if you ever need to serve the site from a subpath again, set `base` accordingly. Every internal link and asset reference should be built from `withBase()`.

## Editing in the CMS

Most edits don't need any of the steps below: **[cms.stacksmagazine.org](https://cms.stacksmagazine.org)** is a visual editor for issues, articles, cartoons, the masthead, the sections, the navigation and redirects. It follows this README's conventions, optimizes images on upload, checks changes the way the build does, and commits them to `main` as the editor who made them. It lives in [`cms/`](cms/), a separate project with its own Worker. The one thing the site uses from it is the [image optimizer](#optimizing-images). See [`cms/README.md`](cms/README.md).

The CMS has to know this site's content rules: where files go, frontmatter fields, `issues.json`'s schema, what fails the build, and the article components. **If you change any of them, update the CMS to match** (the table in [`cms/README.md`](cms/README.md#keeping-the-cms-in-sync-with-the-site) says where). Its editor also renders articles with this site's own article CSS, read from `src/styles/` and `src/components/` when the CMS is built. Its CI workflow ([`.github/workflows/cms-ci.yml`](.github/workflows/cms-ci.yml)) runs on content changes too, and round-trips every article through the editor, so a mismatch shows up as a failed check.

## Adding an article

Every article is one `.mdx` file (frontmatter + body) in `src/content/`, in a folder that decides which issue it belongs to:

- **Part of an issue:** `src/content/issue-<month>-<year>/<slug>.mdx`, e.g. `src/content/issue-april-2026/my-article.mdx`. The folder name must be `issue-` followed by a full lowercase month name and a 4-digit year (e.g. `issue-april-2026`). This also has to be a folder that already has an entry in `src/content/issues.json` (see [Adding an issue](#adding-an-issue) below). The article is served at `/issues/<month>-<year>/<slug>`. If the above conditions are not met, the build will fail.
- **Not part of an issue:** `src/content/no-issue/<yyyy-mm-dd>-<slug>.mdx`, e.g. `src/content/no-issue/2026-10-04-catholic.mdx`. The file name must start with the article's `publishDate` in `yyyy-mm-dd` format, or the build will fail. Its images go in `src/assets/images/no-issue/<yyyy-mm-dd>-<slug>/`. Served at `/articles/<yyyy-mm-dd>-<slug>` instead.

The article's `<slug>` becomes its URL segment, so keep it URL-safe (lowercase, hyphens).

### Frontmatter

| Field | Description | Required |
|---|---|---|
| `title` | The headline. | Yes |
| `subheadline` | The dek, shown under the title. | No |
| `excerpt` | Short description used in section/homepage listing cards and as the meta description fallback. | No |
| `authors` | Byline names, e.g. `["Jane Doe", "John Smith"]`. Use `[]` for no byline. | Yes |
| `publishDate` | `YYYY-MM-DD`. Determines sort order everywhere (homepage, section pages, issue tables of contents). | Yes |
| `section` | Must exactly match a `name` in `src/config/sections.ts`. A section with `customPage: true` (currently just Editorial Cartoons) can't be used here, the build throws. | Yes |
| `issue` | The issue slug it belongs to, should match the folder it lives in. | No |
| `staffAttribution` | `true` adds "\| Staff" after the byline. Default `false`. | No |
| `featuredImage` | The header/card image: either a path to an image in `src/assets/images/`, relative to the `.mdx` file (e.g. `"../../assets/images/issue-april-2026/my-article/cover.jpg"`), or a full external URL. | No |
| `featuredImageAlt` | Alt text for `featuredImage`. | No |
| `featuredImageCaption` | Caption/credit shown under `featuredImage` on the article page. | No |
| `skipFeaturedImage` | `true` hides `featuredImage` on the article page itself (it still shows on cards and in social previews). Use this when the article body already opens with that same image, so it doesn't show twice. Default `false`. | No |
| `customPlacement` | `true` means the article has its own page file, so the default article page isn't built for it. See [Articles with a custom design](#articles-with-a-custom-design). Default `false`. | No |
| `keywords` | `["keyword one", "keyword two"]`. Populates `<meta name="keywords">`. Default empty. | No |

### Example

```mdx
---
title: "My Headline"
subheadline: "A short dek explaining the piece"
excerpt: "One or two sentences for cards and search results."
authors: ["Jane Doe"]
publishDate: 2026-05-01
section: "Essays"
featuredImage: "../../assets/images/issue-april-2026/my-article/cover.jpg"
featuredImageAlt: "Description of the photo"
featuredImageCaption: "Photo by Jane Doe"
issue: "issue-april-2026" # optional
staffAttribution: false # optional
skipFeaturedImage: false # optional
customPlacement: false # optional
keywords: [] # optional
---

import ArticleImage from "../../components/ArticleImage.astro";
import inlinePhoto from "../../assets/images/issue-april-2026/my-article/inline.jpg";

The body is regular Markdown/MDX. Paragraphs, **bold**, *italics*, [links](https://dailycal.org), and `<ArticleImage>` for a photo inline in the text all work:

<ArticleImage src={inlinePhoto} alt="Description of this photo" caption="Photo by Jane Doe" />

More body text continues here.
```

A few important components:
- **`<ArticleImage>`** (`src/components/ArticleImage.astro`) — a single photo with a caption, or a **group** of photos side by side sharing one caption: `<ArticleImage images={[{ src: a, alt: "..." }, { src: b, alt: "..." }]} columns={2} caption="Photo by Jane Doe" />`.
- **`<ArchiveClip>`** (`src/components/ArchiveClip.astro`) — for "From the Stacks" pieces: a dated archival clipping with a lightbox. See any existing `from-the-stacks-*.mdx` for the pattern.

### Adding images

Put an article's images in `src/assets/images/<same folder as the article>/<article-slug>/`, e.g. `src/assets/images/issue-april-2026/my-article/`, and reference them by their path relative to the `.mdx` file (which, from `src/content/<folder>/`, always starts with `../../assets/images/`):
- `featuredImage` as a string in frontmatter: `featuredImage: "../../assets/images/issue-april-2026/my-article/cover.jpg"`, and
- inline images as an import at the top of the `.mdx` file (`import inlinePhoto from "../../assets/images/issue-april-2026/my-article/inline.jpg";`), passed to `<ArticleImage src={inlinePhoto} ... />`.

Astro optimizes these at build time: it converts them to WebP, sets their width and height, and lazy-loads them (except the featured image). A wrong path fails the build. An external URL works too, as a plain string, but isn't optimized.

Run these through the [image optimization pipeline](#optimizing-images) before committing them. Source photos straight off a camera or phone are typically 10-25MB, which is a lot to ship over the wire for something that renders at a few hundred pixels wide.

### Articles with a custom design

Most articles use the default page (`src/components/ArticlePage.astro`). One that needs its own layout sets `customPlacement: true` in its frontmatter and gets its own page file. "Who will watch the watchmen?" (`flock`, in Issue III) is the example to copy. Its files are in folders named after its issue and slug, the same way as its images:

| What | Where |
|---|---|
| Article text | `src/content/issue-december-2026/flock.mdx` |
| Page | `src/pages/issues/december-2026/flock.astro` (no `issue-`, since this path is the URL) |
| Components | `src/components/visuals/issue-december-2026/flock/` |
| Images | `src/assets/images/issue-december-2026/flock/` |
| Files that have to be served as they are, like fonts | `public/assets/issue-december-2026/flock/` |
| Styles and script | `src/styles/flock.css`, `src/scripts/flock.ts` |
| Videos | the `media.dailycal.org` R2 bucket, in `stacks-magazine/flock/` |

- **`src/components/visuals/` is only for visuals made for one article.** Components that any article can use, like `<ArticleImage>`, go directly in `src/components/`.
- **The page has to be at the article's usual URL**, or the build fails, since every link to the article would be dead. It loads the article by its path, so if the article moves, update the page too. The CMS doesn't let these articles move.
- **Keep images out of `public/`.** Astro only optimizes the ones in `src/assets/`. Components show them with `<Image>` from `astro:assets`.
- **Don't commit videos.** They stay in the git history for good, even once deleted. Upload them to R2 and link to them (see `Clip.astro`). When replacing one, give it a new name, since the old one can stay cached.
- **The page picks its layout.** `PageLayout` is the site's standard page, with the top bar, footer and print sale promotions. `BlankLayout`, which it's built on, only has the `<head>` (metadata, SEO, analytics) and global styles, for a page that brings its own navigation and `<main>`.

## Optimizing images

Open [stacksmagazine.org/editors/image-optimization](https://stacksmagazine.org/editors/image-optimization) (or `http://localhost:4321/editors/image-optimization` while `npm run dev` is running) and choose an image. Your browser converts it to a web-optimized JPEG on your own machine, without uploading it anywhere:
- it's scaled down so its long edge is at most 2560px (never scaled up),
- any transparent areas are flattened onto white, since JPEG has no transparency, and
- it's compressed with mozjpeg at quality 85, keeping full-resolution color (4:4:4) so colored edges in illustrations and text stay crisp.

The page shows the old and new resolution and file size. Switch between Original and Optimized to compare the two, then download the optimized `.jpg` and put it in `src/assets/...` instead of the original.

Use Chrome or Safari: Firefox ignores some embedded color profiles, which shifts colors slightly. HEIC (iPhone photos) and TIFF files only open in Safari, and raw camera photo formats don't open anywhere (export these to JPEG or PNG first). Do not optimize svg images, they are already optimized.

To do the same from the command line, to one or more files in place (the original is replaced):

```bash
npm run optimize -- photo.png other-photo.jpg              # converts to JPEG
npm run optimize -- cover.webp --keep-file-format          # a WebP stays a WebP, a PNG stays a PNG, etc.
```

`--keep-file-format` also keeps transparency. A web-sized image is left alone if optimizing it wouldn't make it smaller. This needs Node 22.18 or later, and can't read HEIC photos.

The page, the script and the CMS all use the same code, [`cms/src/lib/images.ts`](cms/src/lib/images.ts).

## Optimizing an issue PDF

The full-magazine PDF from InDesign is made for the printer (300 ppi CMYK images), so it's often 50MB+. To make a copy for reading online:

```bash
npm run optimize-pdf -- ~/Downloads/STACKS3_FULLMAGAZINE.pdf             # writes STACKS3_FULLMAGAZINE-optimized.pdf next to it
npm run optimize-pdf -- ~/Downloads/STACKS3_FULLMAGAZINE.pdf issue-3.pdf # or name the output
```

This needs [Ghostscript](https://www.ghostscript.com/) (`brew install ghostscript` on macOS). It leaves text and other vector art alone, so they stay sharp at any zoom, and only re-encodes the images: anything over 200 ppi is scaled down to 200 ppi (600 ppi for black-and-white line art), and everything is saved as high-quality JPEG with full-resolution color, converted from CMYK to RGB (screens are RGB anyway, and it makes colors look the same in every PDF viewer). It's also set up so browsers can show the first pages before the whole file downloads. The Issue III PDF went from 54MB to 16MB and looks the same zoomed in on a laptop.

The result isn't for printing: send the printer the original. Upload the optimized PDF to the R2 bucket (see below) and put its URL in the issue's `pdf` in `issues.json`.

## Adding an issue

1. Add the issue's cover image to `src/assets/covers/` (and [optimize](#optimizing-images) it).
2. Add an entry to `src/content/issues.json` (it's validated at build time, so a typo or missing field fails the build):
   ```json
   {
     "issue": "Issue III",
     "date": "may-2026",
     "cover": "../assets/covers/issue-may-2026.jpg",
     "pdf": "https://media.dailycal.org/.../Issue_3.pdf",
     "coverAuthor": "Cover Artist Name"
   }
   ```
   - `issue`: display label, e.g. "Issue III"
   - `date`: must match a `src/content/issue-may-2026` folder
   - `cover`: path to the image in `src/assets/covers/`, relative to `issues.json` (e.g. `"../assets/covers/issue-may-2026.jpg"`)
   - `pdf`: print PDF URL, or `""` if digital issue. An issue with one gets a [reader page](#the-reader).
   - `coverAuthor`: or `""` if unknown
3. Add the `src/content/issue-may-2026/` folder and its articles (see [Adding an article](#adding-an-article)).

For the `media.dailycal.org/...` hosting for PDFs, access the R2 bucket from the Cloudflare dashboard.

### The reader

Every issue with a `pdf` can be read page by page at `/reader/<month>-<year>`, which its cover links to. `?page=12` opens it at page 12, and the address keeps up as pages are turned, so it can be copied to share a page. The page is [`src/pages/reader/[issue].astro`](src/pages/reader/[issue].astro), and [`src/scripts/reader.ts`](src/scripts/reader.ts) draws the PDF with [pdf.js](https://mozilla.github.io/pdf.js/).

- Page numbers match the printed ones: page 1 is the front cover and even pages are on the left. PDFs exported as two-page spreads are split into pages. If the first PDF page is a spread, the cover isn't in the file, so the issue's `cover` image is shown as page 1.
- Pages are 8.5 x 11 in. Printing bleed around that is cropped, so pictures line up across two pages.
- The PDF is read straight from where it's hosted, which browsers only allow if the host says so. For `media.dailycal.org` that's a CORS policy on the R2 bucket (Cloudflare dashboard → R2 → the bucket → **Settings** → **CORS Policy**), which has to include:
  ```json
  [
    {
      "AllowedOrigins": ["https://stacksmagazine.org", "https://www.stacksmagazine.org", "http://localhost:4321"],
      "AllowedMethods": ["GET", "HEAD"],
      "AllowedHeaders": ["Range"],
      "ExposeHeaders": ["Accept-Ranges", "Content-Length", "Content-Range"],
      "MaxAgeSeconds": 86400
    }
  ]
  ```
  Without it the reader says it couldn't load the issue and links to the PDF. (`localhost:4321` is for `npm run dev`.) Cached copies keep the headers they were saved with, so after changing the policy, purge the `media.dailycal.org` hostname from `dailycal.org`'s cache. The reader adds `?reader` to the PDF's URL so it never gets a copy that was cached for an ordinary link.
- `media.dailycal.org` also blocks an address that makes more than about 25 requests in 10 seconds, so the reader loads the PDF in a few large parts (`CHUNK_SIZE`).

### Selling print copies

To sell printed copies of an issue, add an optional `printSale` to its `issues.json` entry:

```json
"printSale": {
  "paymentLink": "https://buy.stripe.com/...",
  "price": 5,
  "color": "#fe3778",
  "expires": "2027-01-01T00:00:00-08:00"
}
```

- `paymentLink`: the Stripe Payment Link buyers check out through.
- `price`: in US dollars (`5` shows as "$5", `5.5` as "$5.50").
- `color`: the sale's highlight color as `#rrggbb`, e.g. picked from the cover. It's the bar's background and the order box's accent; the text colors that go with it (dark or white text on it, and a darker shade for small text on white) are worked out from it automatically so they stay readable.
- `expires`: when the sale ends, as an ISO 8601 timestamp with its UTC offset, so the time zone is explicit. For midnight Pacific time use `-08:00` in winter (PST) or `-07:00` in summer (PDT). E.g. `"2027-01-01T00:00:00-08:00"` ends the sale as Jan. 1, 2027 begins, so Dec. 31 is the last day to buy.

While a sale is running, every page gets a bar above the nav ("Issue III (December 2026) is in print. Order a copy for $5 →"), and the issue's page and `/issues/` get an order box above the article list. The homepage shows the box under its cover too, as long as that cover is the issue on sale. During a sale, a popup with the same box also opens on every page load until the visitor dismisses it (the X, Escape, clicking outside it or following one of its links). The dismissal is remembered per issue in their browser's localStorage, so it won't show again until a newer issue goes on sale. If several issues have a sale running, the bar advertises the newest one.

Once a sale ends it disappears on its own, without a rebuild: a small script in each page's `<head>` hides it before the page paints. A build after it ends leaves it out entirely and prints a warning; remove the `printSale` then to silence it.

The **newest** entry in `issues.json` (by `date`) must correspond to the newest `issue-*` folder that actually has articles in it, the homepage build throws a clear error if they don't match, so a new issue can't accidentally ship without its `issues.json` entry (or vice versa).

## Adding a cartoon

Editorial cartoons aren't articles — they're their own content type, one JSON file plus one image per cartoon:

1. Add the image to `src/assets/images/cartoons/<slug>.<avif|png|jpg|jpeg|webp>` (and [optimize](#optimizing-images) it).
2. Add `src/content/cartoons/<slug>.json`:
   ```json
   {
     "slug": "my-cartoon-slug",
     "title": "The Cartoon's Title",
     "author": "Cartoonist Name",
     "date": "2026-05-01"
   }
   ```

`<slug>` must match exactly across the JSON file's name, the `"slug"` field inside it, and the image's file name (extension aside), and must be lowercase words joined by hyphens. The build fails with a full list of every mismatch if any of that's off, so it's hard to get wrong silently.

Cartoons are ordered by `date`; the newest one is what `/sections/editorial-cartoons` redirects to, and what shows on the homepage/section listings.

## Site configuration (`src/config/`)

- **`sections.ts`** — the magazine's sections (Headlines, Essays, etc.), also editable in the CMS. Each has a `name` (must match article frontmatter exactly), `slug` (its URL, `/sections/<slug>`), `description`, and `homepageOrder` (its position in every table of contents, the homepage's "Latest" list and each issue's listing alike; `-1` leaves it off the homepage entirely). Add `customPage: true` for a section that isn't a plain article listing (like Editorial Cartoons) — this excludes it from the generic section-listing page and from being usable as an article's `section`.
- **`issues.json`** — see [Adding an issue](#adding-an-issue) above.
- **`navigation.ts`** — the links in the top bar and mobile menu, also editable in the CMS. `left` and `right` are the two sides of the logo, and each item is a section's `slug`, a `{ label, href }` link, or a dropdown `{ label, href?, items }`. A new section only shows up there once it's added. To give a link an animation, add a `gif`: a path to a file in `public/` (the current ones are in `public/assets/site/animations/`) or a full URL. For a section, that's `{ section: "essays", gif: "/assets/site/animations/essays.gif" }`.
- **`masthead.ts`** — the About page's masthead (Staff / Editors / Creative / Credits), also editable in the CMS. Each section is a list of `{ role, people: [{ name, url? }] }` entries; `url` is optional and links the person's name.

## Other configurations

- **Site-wide SEO defaults** (site name, default description/social image, JSON-LD) live in `src/components/SEO.astro`. Per-page overrides are passed as props to `PageLayout` or `BlankLayout`.
- **`robots.txt`** (`src/pages/robots.txt.ts`) and the sitemap (via the `@astrojs/sitemap` integration in `astro.config.mjs`) are generated at build time from `site`/`base`, not static files — don't add a `public/robots.txt`.
- **Redirects** from old URLs (the old stacks.github.io pages, renamed articles, Issue III's November 2026 URLs) are in `public/_redirects`, one `<old path> <new path> 301` per line (302 if it's temporary), also editable in the CMS. Cloudflare applies them before serving any page, and `*` with `:splat` redirects a whole folder; keep those at the end of the file. When you rename or move a published page, add a line so old links keep working. The CMS does this for you when you move an article, issue or cartoon there.
- **RSS feed** (`src/pages/rss.xml.ts`, served at `/rss.xml`) lists every article, newest first, and is rebuilt on every deploy, so a new article shows up in it automatically. Each item's summary is the article's `excerpt` (or `subheadline`), its image the `featuredImage`, and its authors and section come from the frontmatter. Each item is dated midnight Pacific time on its `publishDate`. Cartoons aren't in it.
- **Fonts and favicon** are in `src/assets/fonts/` and `public/favicon.{ico,png}`.
- **How many articles per section show on the homepage** (currently 3) is `HOMEPAGE_ARTICLES_PER_SECTION` in `src/lib/issues.ts`.
