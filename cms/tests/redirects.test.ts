/**
 * Tests for reading, editing and checking public/_redirects
 * (src/repo/redirects.ts), including the site's real file.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  addGroup,
  isDeadEnd,
  movePage,
  parseRedirects,
  redirectProblems,
  serializeRedirects,
  tidyRedirect,
  type Redirect,
  type RedirectGroup,
} from "../src/repo/redirects";

const REAL = readFileSync(path.resolve(import.meta.dirname, "../../public/_redirects"), "utf8");

const FILE = `# A note about
#
#  the  file

# Old pages
/a.html /about/ 301
/b /c/ 301   # why
/b/ /c/ 301
/proxy /api 200

# Folder
/x /y/ 301
/x/* /y/:splat 301
`;

const PAGES = new Set(["/", "/about/", "/c/", "/y/", "/y/one/"]);
const redirect = (from: string, to: string, permanent = true): Redirect => ({ from, to, permanent });
/** FILE's groups, with entries added to one of them. */
const withEntries = (index: number, ...entries: Redirect[]) => {
  const groups = parseRedirects(FILE);
  return groups.with(index, { ...groups[index], entries: [...groups[index].entries, ...entries] });
};
const problems = (...entries: Redirect[]) => redirectProblems(withEntries(1, ...entries), PAGES);

describe("reading and writing", () => {
  it("leaves unedited files exactly as they are", () => {
    expect(serializeRedirects(parseRedirects(REAL))).toBe(REAL);
    expect(serializeRedirects(parseRedirects(FILE).slice(0, 1))).toBe("# A note about\n#\n#  the  file\n");
  });

  it("groups redirects under their comments", () => {
    const groups = parseRedirects(FILE);
    expect(groups.map((g) => [g.comment, g.entries.length, g.note ?? false])).toEqual([
      ["A note about the file", 0, true],
      ["Old pages", 3, false],
      ["Folder", 2, false],
    ]);
    expect(groups[1].entries[2]).toEqual({ raw: "/proxy /api 200" });
  });

  it("reads a path with and without its slash as one redirect only if both lines agree", () => {
    const text = "/b /c/ 301\n/b/ /d/ 301\n/e /f/ 301\n/e/ /f/ 301\n";
    expect(parseRedirects(text)[0].entries).toMatchObject([{ from: "/b" }, { from: "/b/" }, { from: "/e" }]);
    expect(serializeRedirects(parseRedirects("/b/ /c/ 301\n/b /d/ 301\n"))).toBe("/b/ /c/ 301\n/b /d/ 301\n");
  });

  it("changes only the edited lines", () => {
    const groups = parseRedirects(FILE);
    const [a, b, raw] = groups[1].entries as Redirect[];
    groups[1] = { ...groups[1], comment: "Older pages", entries: [{ ...a, permanent: false }, { ...b, to: "/y/" }, raw] };
    expect(serializeRedirects(groups)).toBe(
      FILE.replace("# Old pages", "# Older pages")
        .replace("/a.html /about/ 301", "/a.html /about/ 302")
        .replace("/b /c/ 301   # why\n/b/ /c/ 301", "/b /y/ 301   # why\n/b/ /y/ 301   # why"),
    );
  });

  it("wraps long comments", () => {
    const text = serializeRedirects([{ comment: "word ".repeat(40).trim(), entries: [redirect("/q.html", "/c/")] }]);
    expect(text.split("\n").every((line) => line.length <= 78)).toBe(true);
    expect(parseRedirects(text)[0].comment).toBe("word ".repeat(40).trim());
  });

  it("keeps wildcards below every exact redirect", () => {
    expect(serializeRedirects(withEntries(1, redirect("/z/*", "/y/:splat")))).toBe(
      `${FILE}\n# Wildcard redirects (keep these last)\n/z/* /y/:splat 301\n`,
    );
    // New groups go above the first wildcard, so nothing has to move.
    const added = addGroup(parseRedirects(FILE), { comment: "New", entries: [redirect("/n.html", "/c/")] });
    expect(serializeRedirects(added)).toBe(FILE.replace("# Folder", "# New\n/n.html /c/ 301\n\n# Folder"));
  });

  it("drops groups without redirects, but not notes", () => {
    const groups = parseRedirects(FILE).map((g): RedirectGroup => ({ ...g, entries: [] }));
    expect(serializeRedirects(groups)).toBe("# A note about\n#\n#  the  file\n");
  });
});

describe("tidyRedirect", () => {
  const tidy = (from: string, to: string) => {
    const { from: f, to: t } = tidyRedirect(redirect(from, to), "https://stacksmagazine.org");
    return [f, t];
  };
  it("uses the site's form of paths", () => {
    expect(tidy("https://www.stacksmagazine.org/old/", " /about ")).toEqual(["/old", "/about/"]);
    expect(tidy("/old.html", "/file.pdf")).toEqual(["/old.html", "/file.pdf"]);
    expect(tidy("/old/*", "/new/:splat")).toEqual(["/old/*", "/new/:splat"]);
    expect(tidy("/old", "https://dailycal.org/x")).toEqual(["/old", "https://dailycal.org/x"]);
    expect(tidy("/old", "https://stacksmagazine.org.example.com/x")).toEqual(["/old", "https://stacksmagazine.org.example.com/x"]);
  });
  it("leaves unedited redirects alone", () => {
    const entry = parseRedirects("/only-slash/ /about 301\n")[0].entries[0] as Redirect;
    expect(tidyRedirect(entry, "https://stacksmagazine.org")).toEqual(entry);
  });
});

describe("redirectProblems", () => {
  it("finds nothing wrong with good redirects", () => {
    expect(problems()).toEqual([]);
    expect(problems(redirect("/d", "/b"), redirect("/e", "https://dailycal.org/"), redirect("/f/:id/*", "/y/:id/:splat"))).toEqual([]);
  });

  it("finds malformed ones", () => {
    expect(problems(redirect("d", "/c/"))).toEqual([expect.stringContaining("must start with a single /")]);
    expect(problems(redirect("/d?x=1", "/c/"))).toEqual([expect.stringContaining("can't have spaces, ? or #")]);
    expect(problems(redirect("/d", "c"))).toEqual([expect.stringContaining("must start with / or https://")]);
    expect(problems(redirect("/d", "/c/:splat"))).toEqual([expect.stringContaining("has no *")]);
    expect(problems(redirect("/d/*/*", "/c/"))).toEqual([expect.stringContaining("only have one *")]);
    expect(problems(redirect("/d", "/c/index.html"))).toEqual([expect.stringContaining('Leave "index" off')]);
  });

  it("finds duplicates, loops, unused wildcards and hidden pages", () => {
    expect(problems(redirect("/a.html", "/c/"))).toEqual(["There are two redirects from /a.html."]);
    expect(problems(redirect("/d", "/e/"), redirect("/e", "/d/"))).toEqual([
      "The redirect from /d goes around in a loop.",
      "The redirect from /e goes around in a loop.",
    ]);
    expect(problems(redirect("/d/*", "/d/e/:splat"))).toEqual(["The redirect from /d/* goes around in a loop."]);
    expect(problems(redirect("/x/z/*", "/c/"))).toEqual(["The redirect from /x/z/* is never used, because /x/* comes first and covers it."]);
    expect(problems(redirect("/c", "/y/"))).toEqual(["The redirect from /c would hide the page at /c/."]);
    expect(problems(redirect("/y/*", "/c/"))).toContain("The redirect from /y/* would hide the page at /y/one/.");
  });

  it("knows which redirects lead nowhere", () => {
    const groups = parseRedirects(FILE);
    const dead = (to: string) => isDeadEnd(redirect("/q", to), groups, PAGES);
    expect([dead("/nope/"), dead("/nope#x")]).toEqual([true, true]);
    expect([dead("/c"), dead("/b"), dead("/x/one"), dead("/file.pdf"), dead("https://dailycal.org")]).toEqual(Array(5).fill(false));
  });
});

describe("movePage", () => {
  it("undoes an issue's redirects when it moves back", () => {
    const issue = { from: "/n/", to: "/d/", published: "/n/", folder: true };
    const there = movePage(parseRedirects("/old /n/one/ 301\n"), issue, new Set(["/d/", "/d/one/"]));
    expect(serializeRedirects(there)).toBe("/old /d/one/ 301\n\n# Moved in the CMS\n/n /d/ 301\n/n/ /d/ 301\n/n/* /d/:splat 301\n");
    const back = { from: "/d/", to: "/n/", published: "/n/", folder: true };
    expect(serializeRedirects(movePage(there, back, new Set(["/n/", "/n/one/"])))).toBe("/old /n/one/ 301\n");
    // Once that's been published, going back needs redirects the other way.
    const published = movePage(parseRedirects(serializeRedirects(there)), { ...back, published: "/d/" }, new Set(["/n/", "/n/one/"]));
    expect(serializeRedirects(published)).toBe("/old /n/one/ 301\n\n# Moved in the CMS\n/d /n/ 301\n/d/ /n/ 301\n/d/* /n/:splat 301\n");
  });

  it("doesn't redirect away from a URL another page has taken", () => {
    const groups = movePage([], { from: "/a/", to: "/b/", published: "/a/" }, new Set(["/a/", "/b/"]));
    expect(serializeRedirects(groups)).toBe("");
  });
});
