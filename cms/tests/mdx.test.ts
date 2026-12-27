/**
 * Tests for the MDX <-> editor document conversion (src/repo/mdx.ts).
 */
import { describe, expect, it } from "vitest";
import { emptyContext, imageSources, parseMdx, serializeMdx, type PMNode } from "../src/repo/mdx";

// Every article's folder is two levels below src/.
const DIR = "src/content/issue-april-2026";

/** Parse then serialize. */
function roundTrip(source: string): string {
  const { doc, context } = parseMdx(source, DIR);
  return serializeMdx(doc, context, DIR);
}

describe("parseMdx", () => {
  it("maps marks, links and headings", () => {
    const { doc } = parseMdx("## Title\n\nSome **bold**, *italic*, <u>under</u> and [a link](https://x.org).\n", DIR);
    expect(doc.content![0]).toEqual({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Title" }] });
    const marks = doc.content![1].content!.filter((n: PMNode) => n.marks).map((n: PMNode) => n.marks![0].type);
    expect(marks).toEqual(["bold", "italic", "underline", "link"]);
  });

  it("resolves image imports to repo paths", () => {
    const source = [
      'import ArticleImage from "../../components/ArticleImage.astro";',
      'import image1 from "../../assets/images/issue-april-2026/b/one.jpg";',
      'import rally from "../../assets/images/issue-april-2026/b/two.jpg";',
      "",
      '<ArticleImage images={[{ src: image1, alt: "One" }, { src: rally, alt: "" }]} columns={2} caption="Both" />',
      "",
    ].join("\n");
    const { doc, context } = parseMdx(source, DIR);
    expect(context.imports).toEqual([
      ["image1", "src/assets/images/issue-april-2026/b/one.jpg"],
      ["rally", "src/assets/images/issue-april-2026/b/two.jpg"],
    ]);
    expect(doc.content![0]).toEqual({
      type: "articleImage",
      attrs: {
        images: [
          { src: "src/assets/images/issue-april-2026/b/one.jpg", alt: "One" },
          { src: "src/assets/images/issue-april-2026/b/two.jpg", alt: "" },
        ],
        group: true,
        columns: 2,
        caption: "Both",
        featured: false,
      },
    });
  });

  it("keeps string sources (URLs and public/ paths) as such", () => {
    const { doc } = parseMdx('<ArticleImage src="https://x.org/a.jpg" alt="" />\n\n<ArticleImage src="/b.jpg" alt="" />\n', DIR);
    expect(doc.content![0].attrs!.images).toEqual([{ src: "https://x.org/a.jpg", alt: "" }]);
    expect(doc.content![1].attrs!.images).toEqual([{ src: "public/b.jpg", alt: "" }]);
  });

  it("keeps unknown JSX and markdown it doesn't model as raw nodes", () => {
    const { doc } = parseMdx("<Mystery prop={1} />\n\n```js\ncode\n```\n\nLine<br/>break\n", DIR);
    expect(doc.content!.map((n: PMNode) => n.type)).toEqual(["rawBlock", "rawBlock", "paragraph"]);
    expect(doc.content![2].content![1]).toEqual({ type: "rawInline", attrs: { source: "<br/>" } });
  });

  it("falls back to raw for components with unsupported props", () => {
    const { doc } = parseMdx('<ArticleImage src={someFunction()} alt="x" />\n\n<ArticleImage src={notImported} alt="x" />\n', DIR);
    expect(doc.content!.map((n: PMNode) => n.type)).toEqual(["rawBlock", "rawBlock"]);
  });

  it("parses ArchiveClip captions as rich text", () => {
    const source = '<ArchiveClip date="Feb. 1, 1924" images={[{ src: "https://x.org/a.jpg", alt: "" }]}>\nCaption with [a link](https://y.org).\n</ArchiveClip>\n';
    const { doc } = parseMdx(source, DIR);
    expect(doc.content![0].type).toBe("archiveClip");
    expect(doc.content![0].attrs).toEqual({ date: "Feb. 1, 1924", images: [{ src: "https://x.org/a.jpg", alt: "" }] });
    expect(doc.content![0].content![0].type).toBe("paragraph");
  });
});

describe("serializeMdx", () => {
  it("round-trips a typical article body unchanged", () => {
    const source = [
      'import ArticleImage from "../../components/ArticleImage.astro";',
      'import HorizontalSeparator from "../../components/HorizontalSeparator.astro";',
      'import image1 from "../../assets/images/issue-april-2026/x/one.jpg";',
      "",
      "A paragraph with **bold**, *italics* and a [link](https://dailycal.org). Q&A, L&D.",
      "",
      '<ArticleImage src={image1} alt="Alt" caption="Photo by Jane Doe" />',
      "",
      "<HorizontalSeparator />",
      "",
      "Last paragraph.",
      "",
    ].join("\n");
    expect(roundTrip(source)).toBe(source);
  });

  it("writes ArchiveClip captions flush left", () => {
    const source = [
      'import ArchiveClip from "../../components/ArchiveClip.astro";',
      'import image1 from "../../assets/images/issue-april-2026/x/a.jpg";',
      "",
      '<ArchiveClip date="1924" images={[{ src: image1, alt: "" }]}>',
      "The caption.",
      "</ArchiveClip>",
      "",
    ].join("\n");
    expect(roundTrip(source)).toBe(source);
  });

  it("keeps unmanaged imports, and image imports used by raw blocks", () => {
    const source = [
      'import Other from "./Other.astro";',
      'import image1 from "../../assets/images/a.jpg";',
      "",
      "<Other src={image1} />",
      "",
    ].join("\n");
    expect(roundTrip(source)).toBe(source);
  });

  it("drops imports of images that were removed", () => {
    const source = [
      'import ArticleImage from "../../components/ArticleImage.astro";',
      'import image1 from "../../assets/images/a.jpg";',
      "",
      '<ArticleImage src={image1} alt="" />',
      "",
      "Text.",
      "",
    ].join("\n");
    const { doc, context } = parseMdx(source, DIR);
    doc.content = doc.content!.filter((node: PMNode) => node.type !== "articleImage");
    expect(serializeMdx(doc, context, DIR)).toBe("Text.\n");
  });

  it("moves whitespace out of bold runs instead of encoding it", () => {
    const doc: PMNode = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "a" },
            { type: "text", text: " bold ", marks: [{ type: "bold" }] },
            { type: "text", text: "b" },
          ],
        },
      ],
    };
    expect(serializeMdx(doc, emptyContext(), DIR)).toBe("a **bold** b\n");
  });

  it("nests overlapping marks and underline", () => {
    const doc: PMNode = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "one ", marks: [{ type: "bold" }] },
            { type: "text", text: "two", marks: [{ type: "bold" }, { type: "italic" }] },
            { type: "text", text: " three", marks: [{ type: "underline" }] },
          ],
        },
      ],
    };
    // Emphasis inside strong is written with underscores, so it never reads as "***".
    expect(serializeMdx(doc, emptyContext(), DIR)).toBe("**one _two_** <u>three</u>\n");
  });

  it("allocates new image imports without clobbering existing names", () => {
    const context = { imports: [["image1", "src/assets/images/old.jpg"]] as [string, string][], preamble: [] };
    const image = (src: string): PMNode => ({
      type: "articleImage",
      attrs: { images: [{ src, alt: "" }], group: false, columns: null, caption: null, featured: false },
    });
    const doc: PMNode = { type: "doc", content: [image("src/assets/images/new.jpg"), image("src/assets/images/old.jpg")] };
    const out = serializeMdx(doc, context, DIR);
    expect(out).toContain('import image1 from "../../assets/images/old.jpg";');
    expect(out).toContain('import image2 from "../../assets/images/new.jpg";');
    expect(out).toContain('<ArticleImage src={image2} alt="" />');
    expect(imageSources(doc)).toEqual(["src/assets/images/new.jpg", "src/assets/images/old.jpg"]);
  });

  it("writes URL and public/ sources as strings, not imports", () => {
    const doc: PMNode = {
      type: "doc",
      content: [
        { type: "articleImage", attrs: { images: [{ src: "https://x.org/a.jpg", alt: "" }], group: false, columns: null, caption: null, featured: false } },
        { type: "archiveClip", attrs: { date: "1924", images: [{ src: "public/b.jpg", alt: "" }] }, content: [{ type: "paragraph" }] },
      ],
    };
    const out = serializeMdx(doc, emptyContext(), DIR);
    expect(out).toContain('<ArticleImage src="https://x.org/a.jpg" alt="" />');
    expect(out).toContain('images={[{ src: "/b.jpg", alt: "" }]}');
    expect(out).not.toMatch(/import image/);
  });

  it("escapes MDX-significant characters in text", () => {
    const doc: PMNode = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "a <b> {c} *d*" }] }] };
    const out = serializeMdx(doc, emptyContext(), DIR);
    expect(parseMdx(out, DIR).doc.content![0].content).toEqual([{ type: "text", text: "a <b> {c} *d*" }]);
  });
});
