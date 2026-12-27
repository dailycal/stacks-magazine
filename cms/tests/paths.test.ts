/**
 * Tests for path conversions (src/repo/paths.ts) and Pacific time handling
 * for print sales (src/lib/time.ts).
 */
import { describe, expect, it } from "vitest";
import { fromRepoPath, relativePath, toRepoPath } from "../src/repo/paths";
import { isoToPacificInput, pacificInputToIso } from "../src/lib/time";

describe("repo paths", () => {
  it("resolves paths written in content files", () => {
    expect(toRepoPath("../../assets/images/a/b.jpg", "src/content/issue-april-2026")).toBe("src/assets/images/a/b.jpg");
    expect(toRepoPath("../assets/covers/x.jpg", "src/content")).toBe("src/assets/covers/x.jpg");
    expect(toRepoPath("/assets/site/x.png", "src/content/no-issue")).toBe("public/assets/site/x.png");
    expect(toRepoPath("https://x.org/a.jpg", "src/content")).toBe("https://x.org/a.jpg");
  });

  it("writes them back the way the site expects", () => {
    expect(fromRepoPath("src/assets/images/a/b.jpg", "src/content/issue-april-2026")).toBe("../../assets/images/a/b.jpg");
    expect(fromRepoPath("src/assets/covers/x.jpg", "src/content")).toBe("../assets/covers/x.jpg");
    expect(fromRepoPath("public/assets/site/x.png", "src/content")).toBe("/assets/site/x.png");
    expect(relativePath("src/content", "src/content/x.json")).toBe("./x.json");
  });
});

describe("Pacific time", () => {
  it("uses -08:00 in winter and -07:00 in summer", () => {
    expect(pacificInputToIso("2027-01-18T23:59:59")).toBe("2027-01-18T23:59:59-08:00");
    expect(pacificInputToIso("2027-07-04T12:00")).toBe("2027-07-04T12:00:00-07:00");
  });

  it("shows a stored time as Pacific wall time", () => {
    expect(isoToPacificInput("2027-01-18T23:59:59-08:00")).toBe("2027-01-18T23:59:59");
    expect(isoToPacificInput("2027-01-19T07:59:59Z")).toBe("2027-01-18T23:59:59");
    expect(isoToPacificInput("nonsense")).toBe("");
  });
});
