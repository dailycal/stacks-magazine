// The links in the top bar, on either side of the logo, and in the mobile
// menu (see src/layouts/PageLayout.astro). A section is listed by its slug, and
// goes by its name in sections.ts. The CMS (cms/) edits this file too, so keep
// `navigation` plain data; it leaves the comments in place.

export interface NavPage {
  label: string;
  // A path on this site, or a full URL.
  href: string;
}

export interface NavDropdown {
  label: string;
  // Makes the label itself a link, and the dropdown open on hover. Without it,
  // the dropdown opens when clicked.
  href?: string;
  // Sections' slugs, or other pages.
  items: (string | NavPage)[];
}

// A link directly in the bar can have an animation, which plays when it's
// hovered over, and when the mobile menu opens. `gif` is a path in public/ or a
// full URL. Use a dark drawing on white: it's shown inverted.
export type NavItem =
  | string
  | { section: string; gif: string }
  | (NavPage & { gif?: string })
  | NavDropdown;

export interface Navigation {
  left: NavItem[];
  right: NavItem[];
}

export const navigation: Navigation = {
  left: [
    { section: "headlines", gif: "/assets/site/animations/on-background.gif" },
    { section: "essays", gif: "/assets/site/animations/essays.gif" },
    "fiction",
    { section: "features", gif: "/assets/site/animations/features.gif" },
  ],
  right: [
    { label: "Visuals", items: ["photo-essays", "editorial-cartoons"] },
    "from-the-stacks",
    { label: "About", href: "/about", items: [{ label: "Issues", href: "/issues" }] },
  ],
};
