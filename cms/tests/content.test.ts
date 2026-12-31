/**
 * Tests for the content operations (src/lib/content.ts) against a real
 * Workspace, with browser storage mocked out.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NavItem } from "../src/repo/types";

vi.mock("../src/lib/storage", () => ({
  load: async () => undefined,
  save: async () => {},
  putBlob: async () => "blob-1",
  getBlob: async () => new Blob(["x"], { type: "image/jpeg" }),
  pruneBlobs: async () => {},
}));

const { Workspace } = await import("../src/lib/workspace");
const content = await import("../src/lib/content");
const { defaultCommitMessage } = await import("../src/repo/changes");
const { parseMdx } = await import("../src/repo/mdx");
const { splitArticle } = await import("../src/repo/frontmatter");
const { newProblems } = await import("../src/repo/validate");

const SALE = { paymentLink: "https://buy.stripe.com/x", price: 5, color: "#fe3778", expires: "2027-01-18T23:59:59-08:00" };

const ISSUES = [
  { issue: "Issue II", date: "april-2026", cover: "../assets/covers/issue-april-2026.jpg", pdf: "", coverAuthor: "A", printSale: SALE },
  { issue: "Issue I", date: "december-2025", cover: "../assets/covers/issue-dec-2025.jpg", pdf: "", coverAuthor: "" },
];

const ARTICLE = `---
title: "FSM"
authors: ["Jackson Woodward"]
publishDate: 2026-04-27
section: "Headlines"
issue: "issue-april-2026"
featuredImage: "../../assets/images/issue-april-2026/fsm/cover.jpg"
---

import ArticleImage from "../../components/ArticleImage.astro";
import image1 from "../../assets/images/issue-april-2026/fsm/one.jpg";

Text.

<ArticleImage src={image1} alt="" />
`;

const OLD_ARTICLE = ARTICLE.replaceAll("april-2026", "december-2025").replace("2026-04-27", "2025-12-01").replace("fsm", "old");

const SECTIONS = `export const sections: Section[] = [
\t{
\t\tname: "Headlines",
\t\tslug: "headlines",
\t\tdescription: "News.",
\t\thomepageOrder: 1,
\t},
];
`;

let ws: InstanceType<typeof Workspace>;

beforeEach(() => {
  ws = new Workspace();
  ws.base = {
    headSha: "head",
    text: {
      "src/content/issues.json": { sha: "s-issues", text: JSON.stringify(ISSUES, null, "\t") + "\n" },
      "src/content/issue-april-2026/fsm.mdx": { sha: "s-fsm", text: ARTICLE },
      "src/content/issue-december-2025/old.mdx": { sha: "s-old", text: OLD_ARTICLE },
      "src/config/sections.ts": { sha: "s-sections", text: SECTIONS },
    },
    assets: {
      "src/assets/images/issue-april-2026/fsm/cover.jpg": { sha: "a1", size: 10 },
      "src/assets/images/issue-april-2026/fsm/one.jpg": { sha: "a2", size: 10 },
      "src/assets/images/issue-december-2025/old/cover.jpg": { sha: "a4", size: 10 },
      "src/assets/images/issue-december-2025/old/one.jpg": { sha: "a5", size: 10 },
      "src/assets/covers/issue-april-2026.jpg": { sha: "a3", size: 10 },
      "src/assets/covers/issue-dec-2025.jpg": { sha: "a6", size: 10 },
    },
  };
});

/** Loads an article into the shape the editor saves. */
function draftOf(path: string) {
  const dir = path.slice(0, path.lastIndexOf("/"));
  const { frontmatter, body } = splitArticle(ws.readText(path)!, dir);
  const { doc, context } = parseMdx(body, dir);
  return { originalPath: path, slug: "fsm", issue: "april-2026" as string | null, frontmatter, doc, context };
}

describe("saveArticle", () => {
  it("records an unchanged save as nothing", async () => {
    await content.saveArticle(ws, draftOf("src/content/issue-april-2026/fsm.mdx"), ["Headlines"]);
    expect(ws.hasChanges).toBe(false);
  });

  it("moves the file and its images when the issue changes", async () => {
    const draft = { ...draftOf("src/content/issue-april-2026/fsm.mdx"), issue: null };
    const path = await content.saveArticle(ws, draft, ["Headlines"]);

    expect(path).toBe("src/content/no-issue/2026-04-27-fsm.mdx");
    const text = ws.readText(path)!;
    expect(text).not.toContain("issue:");
    expect(text).toContain('featuredImage: "../../assets/images/no-issue/2026-04-27-fsm/cover.jpg"');
    expect(text).toContain('import image1 from "../../assets/images/no-issue/2026-04-27-fsm/one.jpg";');
    expect(ws.exists("src/content/issue-april-2026/fsm.mdx")).toBe(false);
    expect(ws.drafts.files["src/assets/images/no-issue/2026-04-27-fsm/one.jpg"]).toMatchObject({ kind: "copy", sha: "a2" });
    expect(ws.drafts.files["src/assets/images/issue-april-2026/fsm/one.jpg"]).toMatchObject({ kind: "delete", baseSha: "a2" });
    expect(defaultCommitMessage(ws.drafts.changes)).toBe("Edited 2026-04-27-fsm");
  });

  it("places an uploaded image in the article's image folder", async () => {
    const draft = draftOf("src/content/issue-april-2026/fsm.mdx");
    draft.frontmatter.featuredImage = "upload:blob-9/new photo.jpg";
    await content.saveArticle(ws, draft, ["Headlines"]);
    const text = ws.readText("src/content/issue-april-2026/fsm.mdx")!;
    expect(text).toContain('featuredImage: "../../assets/images/issue-april-2026/fsm/new-photo.jpg"');
    expect(ws.drafts.files["src/assets/images/issue-april-2026/fsm/new-photo.jpg"]).toMatchObject({ kind: "blob", blobId: "blob-9" });
  });

  it("refuses a slug that's taken", async () => {
    ws.base.text["src/content/issue-april-2026/other.mdx"] = { sha: "x", text: ARTICLE };
    const draft = { ...draftOf("src/content/issue-april-2026/fsm.mdx"), slug: "other" };
    await expect(content.saveArticle(ws, draft, ["Headlines"])).rejects.toThrow(/already uses this slug/);
  });
});

describe("saveIssue", () => {
  const base = {
    originalDate: "april-2026",
    name: "Issue II",
    date: "april-2026",
    coverAuthor: "A",
    cover: "src/assets/covers/issue-april-2026.jpg",
    pdf: "",
    printSale: SALE,
  };

  it("moves every article, image and the cover when the date changes", async () => {
    await content.saveIssue(ws, { ...base, date: "may-2026" });

    const moved = ws.readText("src/content/issue-may-2026/fsm.mdx")!;
    expect(moved).toContain('issue: "issue-may-2026"');
    expect(moved).toContain('import image1 from "../../assets/images/issue-may-2026/fsm/one.jpg";');
    expect(moved).toContain('featuredImage: "../../assets/images/issue-may-2026/fsm/cover.jpg"');
    expect(ws.exists("src/content/issue-april-2026/fsm.mdx")).toBe(false);
    expect(ws.exists("src/assets/images/issue-may-2026/fsm/cover.jpg")).toBe(true);
    expect(ws.exists("src/assets/covers/issue-may-2026.jpg")).toBe(true);

    const issues = JSON.parse(ws.readText("src/content/issues.json")!);
    expect(issues.map((i: { date: string }) => i.date)).toEqual(["may-2026", "december-2025"]);
    expect(issues[0].cover).toBe("../assets/covers/issue-may-2026.jpg");
    expect(ws.readText("src/content/issues.json")).toContain("\n\t{"); // keeps tab indentation
    expect(defaultCommitMessage(ws.drafts.changes)).toBe("Edited issue may-2026");
    expect(newProblems(ws.baseReader(), ws)).toEqual([]);
  });

  it("keeps the print sale and key order, and can remove the sale", async () => {
    await content.saveIssue(ws, { ...base, coverAuthor: "B" });
    let entry = JSON.parse(ws.readText("src/content/issues.json")!)[0];
    expect(Object.keys(entry)).toEqual(["issue", "date", "cover", "pdf", "coverAuthor", "printSale"]);
    expect(entry.printSale).toEqual(SALE);

    await content.saveIssue(ws, { ...base, coverAuthor: "B", printSale: null });
    entry = JSON.parse(ws.readText("src/content/issues.json")!)[0];
    expect(entry.printSale).toBeUndefined();
  });

  it("checks the print sale like the site's build", async () => {
    await expect(content.saveIssue(ws, { ...base, printSale: { ...SALE, color: "pink" } })).rejects.toThrow(/color/);
    await expect(content.saveIssue(ws, { ...base, printSale: { ...SALE, expires: "2027-01-18T23:59:59" } })).rejects.toThrow(/ends/);
    await expect(content.saveIssue(ws, { ...base, printSale: { ...SALE, price: 0 } })).rejects.toThrow(/price/);
  });

  it("takes a PDF URL, not anything else", async () => {
    await content.saveIssue(ws, { ...base, pdf: "https://media.dailycal.org/x.pdf" });
    expect(JSON.parse(ws.readText("src/content/issues.json")!)[0].pdf).toBe("https://media.dailycal.org/x.pdf");
    await expect(content.saveIssue(ws, { ...base, pdf: "x.pdf" })).rejects.toThrow(/PDF/);
  });

  it("names a new issue's cover after its date, and won't push it without articles", async () => {
    await content.saveIssue(ws, {
      originalDate: null,
      name: "Issue III",
      date: "december-2026",
      coverAuthor: "",
      cover: "upload:blob-2/cover.jpg",
      pdf: "",
      printSale: null,
    });
    const entry = JSON.parse(ws.readText("src/content/issues.json")!)[0];
    expect(entry).toEqual({ issue: "Issue III", date: "december-2026", cover: "../assets/covers/issue-december-2026.jpg", pdf: "", coverAuthor: "" });
    expect(defaultCommitMessage(ws.drafts.changes)).toBe("Added issue december-2026");
    // The homepage's build needs the newest issue to have articles.
    expect(newProblems(ws.baseReader(), ws)).toEqual([expect.stringMatching(/newest issue \(december-2026\) has no articles/)]);
  });

  it("keeps an article's customPlacement when it's saved", async () => {
    const path = "src/content/issue-april-2026/fsm.mdx";
    const dir = "src/content/issue-april-2026";
    ws.base!.text[path] = { sha: "s-fsm", text: ARTICLE.replace("\n---\n\nimport", "\ncustomPlacement: true\n---\n\nimport") };
    const { frontmatter, body } = splitArticle(ws.readText(path)!, dir);
    expect(frontmatter.customPlacement).toBe(true);

    const edited = { ...frontmatter, title: "New title" };
    await content.saveArticle(ws, { originalPath: path, slug: "fsm", issue: "april-2026", frontmatter: edited, ...parseMdx(body, dir) }, ["Headlines"]);
    expect(ws.readText(path)).toMatch(/^title: "New title"$/m);
    expect(ws.readText(path)).toMatch(/^customPlacement: true$/m);
  });

  it("won't turn customPlacement on", async () => {
    const dir = "src/content/issue-april-2026";
    const { frontmatter, body } = splitArticle(ARTICLE, dir);
    const draft = { slug: "fsm", issue: "april-2026", frontmatter: { ...frontmatter, customPlacement: true }, ...parseMdx(body, dir) };
    for (const change of [{ originalPath: `${dir}/fsm.mdx` }, { originalPath: null, slug: "new" }]) {
      await expect(content.saveArticle(ws, { ...draft, ...change }, ["Headlines"])).rejects.toThrow(/only be turned on/);
    }
    expect(ws.drafts.files).toEqual({});
  });

  it("won't move or delete an article with customPlacement", async () => {
    const path = "src/content/issue-april-2026/fsm.mdx";
    const dir = "src/content/issue-april-2026";
    ws.base!.text[path] = { sha: "s-fsm", text: ARTICLE.replace("\n---\n\nimport", "\ncustomPlacement: true\n---\n\nimport") };
    const { frontmatter, body } = splitArticle(ws.readText(path)!, dir);
    const draft = { originalPath: path, slug: "fsm", issue: "april-2026" as string | null, frontmatter, ...parseMdx(body, dir) };
    const save = (change: Partial<typeof draft>) => content.saveArticle(ws, { ...draft, ...change }, ["Headlines"]);

    expect(content.customPlacementArticles(ws, "april-2026")).toEqual([{ path, slug: "fsm", title: frontmatter.title }]);
    expect(content.customPlacementArticles(ws, "december-2025")).toEqual([]);
    await expect(save({ slug: "other" })).rejects.toThrow(/its slug can't/);
    await expect(save({ issue: "december-2025" })).rejects.toThrow(/its issue can't/);
    await expect(save({ issue: null })).rejects.toThrow(/its issue can't/);
    await expect(save({ frontmatter: { ...frontmatter, publishDate: "2026-04-28" } })).rejects.toThrow(/its publish date can't/);
    await expect(save({ frontmatter: { ...frontmatter, customPlacement: undefined } })).rejects.toThrow(/customPlacement setting can't/);
    await expect(content.deleteArticle(ws, path)).rejects.toThrow(/can't be deleted/);

    const issue = {
      originalDate: "april-2026", name: "Issue II", date: "april-2026", coverAuthor: "B",
      cover: "src/assets/covers/issue-april-2026.jpg", pdf: "", printSale: null,
    };
    await expect(content.saveIssue(ws, { ...issue, date: "may-2026" })).rejects.toThrow(/its date can't/);
    expect(ws.drafts.files).toEqual({});
    // Everything else about the issue can still change.
    await content.saveIssue(ws, issue);
    expect(content.readIssues(ws)[0].coverAuthor).toBe("B");
  });

  it("won't delete an issue that still has articles", async () => {
    await expect(content.deleteIssue(ws, "april-2026")).rejects.toThrow(/still has 1 article/);
  });
});

describe("saveCartoon", () => {
  it("names the JSON and image after the slug", async () => {
    await content.saveCartoon(ws, {
      originalSlug: null,
      cartoon: { slug: "a-cartoon", title: "A Cartoon", author: "K", date: "2026-05-01" },
      image: "upload:blob-3/drawing.jpg",
    });
    expect(JSON.parse(ws.readText("src/content/cartoons/a-cartoon.json")!)).toEqual({ slug: "a-cartoon", title: "A Cartoon", author: "K", date: "2026-05-01" });
    expect(ws.exists("src/assets/images/cartoons/a-cartoon.jpg")).toBe(true);
    expect(newProblems(ws.baseReader(), ws)).toEqual([]);
  });

  it("refuses SVG images, which the site's cartoon loader skips", async () => {
    await expect(
      content.saveCartoon(ws, {
        originalSlug: null,
        cartoon: { slug: "b", title: "B", author: "K", date: "2026-05-01" },
        image: "upload:blob-4/drawing.svg",
      }),
    ).rejects.toThrow(/not SVG/);
  });
});

describe("saveMasthead", () => {
  const MASTHEAD = `export const masthead = {
  // Staff section
  staff: {
    entries: [
      { role: "Editor", people: [{ name: "Ann" }] },
    ],
  },
};
`;

  beforeEach(() => {
    ws.base.text["src/config/masthead.ts"] = { sha: "s-masthead", text: MASTHEAD };
  });

  it("saves trimmed edits as one change to the file", async () => {
    await content.saveMasthead(ws, { staff: { entries: [{ role: " Editor ", people: [{ name: "Bea ", url: " https://bea.org" }] }] } });
    expect(ws.readText("src/config/masthead.ts")).toBe(MASTHEAD.replace('{ name: "Ann" }', '{ name: "Bea", url: "https://bea.org" }'));
    expect(ws.pendingFiles().map((file) => file.path)).toEqual(["src/config/masthead.ts"]);
    expect(defaultCommitMessage(ws.drafts.changes)).toBe("Edited masthead");
    expect(newProblems(ws.baseReader(), ws)).toEqual([]);
  });

  it("refuses incomplete entries and unsafe links", async () => {
    const save = (role: string, people: { name: string; url?: string }[]) => content.saveMasthead(ws, { staff: { entries: [{ role, people }] } });
    await expect(save("", [{ name: "Ann" }])).rejects.toThrow(/role needs a name/);
    await expect(save("Editor", [{ name: " " }])).rejects.toThrow(/missing a name/);
    await expect(save("Editor", [])).rejects.toThrow(/at least one person/);
    await expect(save("Editor", [{ name: "Ann", url: "javascript:alert(1)" }])).rejects.toThrow(/link must start/);
    expect(ws.hasChanges).toBe(false);
  });
});

describe("saveSections", () => {
  const drafts = () => content.readSections(ws).map((section) => ({ originalName: section.name as string | null, section }));
  const added = (name: string, slug: string) => ({ originalName: null, section: { name, slug, description: "New.", homepageOrder: 1 } });

  it("renames a section in its articles, changing nothing else in them", async () => {
    const [headlines] = drafts();
    await content.saveSections(ws, [{ ...headlines, section: { ...headlines.section, name: "News" } }]);
    expect(ws.readText("src/config/sections.ts")).toBe(SECTIONS.replace('name: "Headlines"', 'name: "News"'));
    expect(ws.readText("src/content/issue-april-2026/fsm.mdx")).toBe(ARTICLE.replace('section: "Headlines"', 'section: "News"'));
    expect(ws.pendingFiles()).toHaveLength(3);
    expect(defaultCommitMessage(ws.drafts.changes)).toBe("Edited sections");
    expect(newProblems(ws.baseReader(), ws)).toEqual([]);
  });

  it("adds sections and numbers them in order, hidden ones last", async () => {
    const hidden = added("Hidden", "hidden");
    hidden.section.homepageOrder = -1;
    await content.saveSections(ws, [hidden, added("First", "first"), ...drafts()]);
    expect(content.readSections(ws).map((s) => [s.name, s.homepageOrder])).toEqual([
      ["First", 1],
      ["Headlines", 2],
      ["Hidden", -1],
    ]);
  });

  it("only removes sections without articles", async () => {
    await expect(content.saveSections(ws, [added("Other", "other")])).rejects.toThrow(/still has 2 articles/);
    await content.saveSections(ws, [...drafts(), added("Other", "other")]);
    await content.saveSections(ws, drafts().slice(0, 1));
    expect(ws.hasChanges).toBe(false);
  });

  it("refuses duplicates, changed slugs and incomplete sections", async () => {
    const [headlines] = drafts();
    await expect(content.saveSections(ws, [headlines, added("headlines", "x")])).rejects.toThrow(/Two sections are named/);
    await expect(content.saveSections(ws, [headlines, added("X", "headlines")])).rejects.toThrow(/have the slug/);
    await expect(content.saveSections(ws, [headlines, added("X", "Bad Slug")])).rejects.toThrow(/must be lowercase/);
    await expect(content.saveSections(ws, [headlines, added(" ", "x")])).rejects.toThrow(/needs a name/);
    await expect(content.saveSections(ws, [{ ...headlines, section: { ...headlines.section, slug: "news" } }])).rejects.toThrow(/can't be changed/);
  });

  it("keeps sections the site's code refers to", async () => {
    ws.base.text["src/config/sections.ts"].text = SECTIONS.replace("];", '\t{ name: "Photo Essays", slug: "photo-essays", description: "P.", homepageOrder: 2 },\n];');
    const [headlines, photos] = drafts();
    await expect(content.saveSections(ws, [headlines])).rejects.toThrow(/can't be removed/);
    await expect(content.saveSections(ws, [headlines, { ...photos, section: { ...photos.section, name: "Photos" } }])).rejects.toThrow(/can't be renamed/);
  });
});

describe("automatic redirects", () => {
  const redirects = () => ws.readText("public/_redirects");
  const load = (path: string) => {
    const { frontmatter, body } = splitArticle(ws.readText(path)!, path.slice(0, path.lastIndexOf("/")));
    return { frontmatter, ...parseMdx(body, path.slice(0, path.lastIndexOf("/"))) };
  };
  /** Moves an article to a new slug in the April issue. */
  const rename = (from: string, to: string) => {
    const path = `src/content/issue-april-2026/${from}.mdx`;
    return content.saveArticle(ws, { originalPath: path, slug: to, issue: "april-2026", ...load(path) }, ["Headlines"]);
  };

  it("lead from a published article's old URL to its latest one, and go away if it moves back", async () => {
    await rename("fsm", "fsm-two");
    expect(redirects()).toBe(
      "# Moved in the CMS\n/issues/april-2026/fsm /issues/april-2026/fsm-two/ 301\n/issues/april-2026/fsm/ /issues/april-2026/fsm-two/ 301\n",
    );
    await rename("fsm-two", "fsm-three");
    expect(redirects()).toContain("/issues/april-2026/fsm /issues/april-2026/fsm-three/ 301");
    expect(redirects()).not.toContain("fsm-two");
    expect(defaultCommitMessage(ws.drafts.changes)).toBe("Edited fsm-three");
    expect(newProblems(ws.baseReader(), ws)).toEqual([]);
    await rename("fsm-three", "fsm");
    expect(redirects()?.trim() ?? "").toBe("");
  });

  it("aren't added when nothing moved, or for articles that were never published", async () => {
    await rename("fsm", "fsm");
    const { frontmatter, doc, context } = load("src/content/issue-april-2026/fsm.mdx");
    const plain = { ...frontmatter, featuredImage: undefined };
    const draft = { slug: "new-one", issue: "april-2026", frontmatter: plain, doc: { type: "doc", content: [{ type: "paragraph" }] }, context };
    const path = await content.saveArticle(ws, { originalPath: null, ...draft }, ["Headlines"]);
    await content.saveArticle(ws, { originalPath: path, ...draft, slug: "newer" }, ["Headlines"]);
    expect(redirects()).toBeNull();
  });

  it("cover an issue and everything in it when its date changes", async () => {
    ws.base.text["public/_redirects"] = { sha: "s-r", text: "/old.html /issues/april-2026/fsm/ 301\n" };
    const issue = content.readIssues(ws)[0];
    const draft = { name: issue.issue, date: "may-2026", cover: "src/assets/covers/issue-april-2026.jpg", pdf: "", coverAuthor: "A", printSale: SALE };
    await content.saveIssue(ws, { originalDate: "april-2026", ...draft } as never);
    expect(redirects()).toBe(`/old.html /issues/may-2026/fsm/ 301

# Moved in the CMS
/issues/april-2026 /issues/may-2026/ 301
/issues/april-2026/ /issues/may-2026/ 301
/issues/april-2026/* /issues/may-2026/:splat 301
`);
    expect(newProblems(ws.baseReader(), ws)).toEqual([]);
  });

  it("cover the reader page of an issue with a PDF when its date changes", async () => {
    const issue = content.readIssues(ws)[0];
    const pdf = "https://media.dailycal.org/x.pdf";
    ws.base.text["src/content/issues.json"] = { sha: "s-i", text: JSON.stringify([{ ...issue, pdf }]) };
    const draft = { name: issue.issue, date: "may-2026", cover: "src/assets/covers/issue-april-2026.jpg", pdf, coverAuthor: "A", printSale: SALE };
    await content.saveIssue(ws, { originalDate: "april-2026", ...draft } as never);
    expect(redirects()).toContain("/reader/april-2026 /reader/may-2026/ 301\n/reader/april-2026/ /reader/may-2026/ 301\n");
    expect(newProblems(ws.baseReader(), ws)).toEqual([]);
  });
});

describe("saveRedirects", () => {
  beforeEach(() => {
    ws.base.text["public/_redirects"] = { sha: "s-r", text: "# Old\n/a.html /issues/ 301\n\n# Folder\n/b/* /issues/:splat 301\n" };
  });
  const add = (from: string, to: string, permanent = true) => {
    const [first, ...rest] = content.readRedirects(ws);
    return content.saveRedirects(ws, [{ ...first, entries: [...first.entries, { from, to, permanent }] }, ...rest]);
  };

  it("adds redirects, tidying what was typed", async () => {
    await add(" https://stacksmagazine.org/fsm/ ", "stacksmagazine.org/issues/april-2026/fsm", false);
    expect(ws.readText("public/_redirects")).toBe(
      "# Old\n/a.html /issues/ 301\n/fsm /issues/april-2026/fsm/ 302\n/fsm/ /issues/april-2026/fsm/ 302\n\n# Folder\n/b/* /issues/:splat 301\n",
    );
    expect(defaultCommitMessage(ws.drafts.changes)).toBe("Edited redirects");
  });

  it("refuses ones that wouldn't work", async () => {
    await expect(add("/a.html", "/issues/")).rejects.toThrow(/two redirects from \/a.html/);
    await expect(add("/issues/april-2026/fsm", "/issues/")).rejects.toThrow(/hide the page at \/issues\/april-2026\/fsm\//);
    await expect(add("", "/issues/")).rejects.toThrow(/needs an original path/);
    expect(ws.hasChanges).toBe(false);
  });
});

describe("saveNavigation", () => {
  const NAVIGATION = `export const navigation: Navigation = {
  // By the logo
  left: ["headlines"],
  right: [{ label: "About", href: "/about", items: [{ label: "Issues", href: "/issues" }] }],
};
`;
  beforeEach(() => {
    ws.base.text["src/config/navigation.ts"] = { sha: "s-nav", text: NAVIGATION };
  });

  it("saves the links, tidied, and nothing else", async () => {
    const { left, right } = content.readNavigation(ws);
    await content.saveNavigation(ws, { left: [...left, { label: " Shop ", href: " https://stacksmagazine.org/shop " }], right });
    expect(ws.readText("src/config/navigation.ts")).toBe(
      NAVIGATION.replace('["headlines"]', '["headlines", { label: "Shop", href: "/shop" }]'),
    );
    expect(defaultCommitMessage(ws.drafts.changes)).toBe("Edited navigation");
    expect(newProblems(ws.baseReader(), ws)).toEqual([]);
  });

  it("adds and removes a section's GIF", async () => {
    const { right } = content.readNavigation(ws);
    await content.saveNavigation(ws, { left: [{ section: "headlines", gif: " https://stacksmagazine.org/a.gif " }], right });
    expect(ws.readText("src/config/navigation.ts")).toBe(
      NAVIGATION.replace('["headlines"]', '[{ section: "headlines", gif: "/a.gif" }]'),
    );
    await content.saveNavigation(ws, { left: [{ section: "headlines", gif: " " }], right });
    expect(ws.hasChanges).toBe(false);
  });

  it("refuses links that wouldn't work", async () => {
    const save = (item: NavItem) => content.saveNavigation(ws, { left: [item], right: [] });
    await expect(save("nope")).rejects.toThrow(/no section has that slug/);
    await expect(save({ label: "Empty", items: [] })).rejects.toThrow(/dropdown in the navigation is empty/);
    await expect(save({ label: "", href: "/about" })).rejects.toThrow(/needs a label/);
    await expect(save({ label: "X", href: "javascript:alert(1)" })).rejects.toThrow(/must start with/);
    await expect(save({ section: "headlines", gif: "a.gif" })).rejects.toThrow(/GIF link for "Headlines"/);
    expect(ws.hasChanges).toBe(false);
  });

  it("keeps a section that's in it from being removed", async () => {
    await expect(content.saveSections(ws, [])).rejects.toThrow(/is in the top navigation/);
  });
});
