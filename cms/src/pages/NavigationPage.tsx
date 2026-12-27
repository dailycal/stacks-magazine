/**
 * Editing the links in the site's top bar (and its mobile menu): sections,
 * other pages, and dropdowns of them, on either side of the logo.
 */
import type { ReactNode } from "react";
import type { NavDropdown, Navigation, NavItem, NavLink, NavPage } from "../repo/types";
import { gifOf, isDropdown, isTooWide, navLabel, sectionOf, sectionsInNavigation, withGif } from "../repo/navigation";
import { pageUrls } from "../repo/pages";
import { PUBLIC_DIR } from "../repo/paths";
import { isDeadEnd } from "../repo/redirects";
import { readNavigation, readRedirects, readSections, saveNavigation } from "../lib/content";
import { useWorkspace } from "../lib/hooks";
import { ConfigEditor } from "../components/ConfigEditor";
import { ItemButtons } from "../components/fields";

const SIDES = [
  { side: "left", other: "right", title: "Left of the logo" },
  { side: "right", other: "left", title: "Right of the logo" },
] as const;

export function NavigationPage() {
  const ws = useWorkspace();
  return (
    <ConfigEditor
      title="Navigation"
      read={readNavigation}
      save={saveNavigation}
      note="Sections go by their names in Config → Sections. The mobile menu has the same links, with the dropdowns last. A GIF plays when its link is hovered over, and when the mobile menu opens. It's shown inverted, so use a dark drawing on white."
    >
      {(navigation, setNavigation) =>
        SIDES.map(({ side, other, title }) => (
          <section className="panel" key={side}>
            <h2 className="section-heading">{title}</h2>
            {isTooWide(navigation[side], readSections(ws)) && (
              <div className="alert">These may not all fit beside the logo on smaller screens. Move some into a dropdown.</div>
            )}
            <div className="stack">
              {navigation[side].map((item, i) => (
                <ItemBox
                  key={i}
                  item={item}
                  items={navigation[side]}
                  index={i}
                  navigation={navigation}
                  other={other}
                  onChange={(items) => setNavigation({ ...navigation, [side]: items })}
                  onMoveAcross={() =>
                    setNavigation({
                      ...navigation,
                      [side]: navigation[side].toSpliced(i, 1),
                      // Next to the logo, the nearest place on the other side.
                      [other]: other === "right" ? [item, ...navigation.right] : [...navigation.left, item],
                    } as Navigation)
                  }
                />
              ))}
              <AddButtons
                navigation={navigation}
                onAdd={(item) => setNavigation({ ...navigation, [side]: [...navigation[side], item] })}
                dropdowns
              />
            </div>
          </section>
        ))
      }
    </ConfigEditor>
  );
}

/** A link or dropdown in the top bar. */
function ItemBox({
  item,
  items,
  index,
  navigation,
  other,
  onChange,
  onMoveAcross,
}: {
  item: NavItem;
  items: NavItem[];
  index: number;
  navigation: Navigation;
  other: "left" | "right";
  onChange: (items: NavItem[]) => void;
  onMoveAcross: () => void;
}) {
  const sections = readSections(useWorkspace());
  const label = navLabel(item, sections) || "link";
  const buttons = (
    <>
      <button type="button" className="btn btn-sm" aria-label={`Move ${label} to the ${other}`} onClick={onMoveAcross}>
        {other === "right" ? "To right" : "To left"}
      </button>
      <ItemButtons items={items} index={index} onChange={onChange} label={label} />
    </>
  );

  if (!isDropdown(item)) {
    return (
      <div className="item-box">
        <LinkRow
          link={sectionOf(item) ?? (item as NavPage)}
          onChange={(link) => onChange(items.with(index, withGif(link, gifOf(item))))}
          buttons={buttons}
        />
        <GifRow gif={gifOf(item)} label={label} onChange={(gif) => onChange(items.with(index, withGif(item, gif)))} />
      </div>
    );
  }

  const set = (change: Partial<NavDropdown>) => onChange(items.with(index, { ...item, ...change }));
  return (
    <div className="item-box">
      <div className="item-row">
        <input
          className="input item-name"
          aria-label="Dropdown label"
          placeholder="Dropdown label"
          value={item.label}
          onChange={(e) => set({ label: e.target.value })}
        />
        <input
          className="input input-mono"
          aria-label="URL (optional)"
          placeholder="URL (optional)"
          title="Makes the label a link, and the dropdown open on hover instead of when clicked"
          value={item.href ?? ""}
          onChange={(e) => set({ href: e.target.value || undefined })}
        />
        {buttons}
      </div>
      {item.href && <DeadEndHint href={item.href} />}
      <div className="item-list">
        {item.items.map((link, i) => (
          <LinkRow
            key={i}
            link={link}
            onChange={(next) => set({ items: item.items.with(i, next) })}
            buttons={
              <ItemButtons
                items={item.items}
                index={i}
                onChange={(next) => set({ items: next })}
                label={navLabel(link, sections) || "link"}
              />
            }
          />
        ))}
        <AddButtons navigation={navigation} onAdd={(link) => set({ items: [...item.items, link as NavLink] })} />
      </div>
    </div>
  );
}

/** A section (by name) or another page (label and URL), with its buttons. */
function LinkRow({ link, onChange, buttons }: { link: NavLink; onChange: (link: NavLink) => void; buttons: ReactNode }) {
  const sections = readSections(useWorkspace());
  if (typeof link === "string") {
    return (
      <div className="item-row">
        <span className="nav-section">
          {navLabel(link, sections)} <span className="hint mono">/sections/{link}</span>
        </span>
        {buttons}
      </div>
    );
  }
  const set = (change: Partial<NavPage>) => onChange({ ...link, ...change });
  return (
    <div>
      <div className="item-row">
        <input className="input" aria-label="Label" placeholder="Label" value={link.label} onChange={(e) => set({ label: e.target.value })} />
        <input
          className="input input-mono"
          aria-label="URL"
          placeholder="/page or https://…"
          value={link.href}
          onChange={(e) => set({ href: e.target.value })}
        />
        {buttons}
      </div>
      <DeadEndHint href={link.href} />
    </div>
  );
}

/** The link to an item's animation. */
function GifRow({ gif, label, onChange }: { gif: string; label: string; onChange: (gif: string) => void }) {
  const ws = useWorkspace();
  const missing = /^\/[^/]/.test(gif) && !ws.exists(PUBLIC_DIR + gif.replace(/[?#].*$/, ""));
  return (
    <div className="item-list">
      <label className="item-row">
        <span className="hint">Hover GIF</span>
        <input
          className="input input-mono"
          aria-label={`GIF for ${label}`}
          placeholder="Link to a GIF (optional)"
          title={gif || undefined}
          value={gif}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      {missing && <span className="hint">There's no file at {gif} on the site.</span>}
    </div>
  );
}

/** Points out a URL on the site that has no page. */
function DeadEndHint({ href }: { href: string }) {
  const ws = useWorkspace();
  if (!isDeadEnd({ to: href }, readRedirects(ws), pageUrls(ws))) return null;
  return <span className="hint">There's no page at {href}.</span>;
}

/** Adds a section that isn't in the navigation yet, another page, or a dropdown. */
function AddButtons({
  navigation,
  onAdd,
  dropdowns,
}: {
  navigation: Navigation;
  onAdd: (item: NavItem) => void;
  dropdowns?: boolean;
}) {
  const listed = sectionsInNavigation(navigation);
  const available = readSections(useWorkspace()).filter(({ slug }) => !listed.has(slug));
  return (
    <div className="nav-add">
      <select
        className="select"
        aria-label="Add a section"
        value=""
        disabled={available.length === 0}
        title={available.length === 0 ? "Every section is in the navigation" : undefined}
        onChange={(e) => onAdd(e.target.value)}
      >
        <option value="">Add section…</option>
        {available.map(({ slug, name }) => (
          <option key={slug} value={slug}>
            {name}
          </option>
        ))}
      </select>
      <button type="button" className="btn btn-sm" onClick={() => onAdd({ label: "", href: "" })}>
        Add link
      </button>
      {dropdowns && (
        <button type="button" className="btn btn-sm" onClick={() => onAdd({ label: "", items: [] })}>
          Add dropdown
        </button>
      )}
    </div>
  );
}
