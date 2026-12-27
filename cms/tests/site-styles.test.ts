/**
 * Tests for the scoping of the site's CSS for the editor preview
 * (vite/site-styles.ts).
 */
import { describe, expect, it } from "vitest";
import { scopeCss } from "../vite/site-styles";

describe("scopeCss", () => {
  it("turns page-level selectors into the preview wrapper", () => {
    expect(scopeCss(":root { --a: 1 } body { color: red } html body p { margin: 0 }")).toBe(
      ".site-preview { --a: 1 } .site-preview { color: red } .site-preview p { margin: 0 }",
    );
  });

  it("scopes everything else inside it, unwrapping :global()", () => {
    expect(scopeCss(".a :global(img), h2 { x: y }")).toBe(".site-preview .a img, .site-preview h2 { x: y }");
    expect(scopeCss("@media (min-width: 1px) { .a { x: y } }")).toBe("@media (min-width: 1px) { .site-preview .a { x: y } }");
  });

  it("leaves @font-face and keyframes alone", () => {
    const css = '@font-face { font-family: "X"; src: url(x.ttf) } @keyframes k { from { a: b } to { a: c } }';
    expect(scopeCss(css)).toBe(css);
  });
});
