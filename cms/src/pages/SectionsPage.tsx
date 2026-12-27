/**
 * Editing the magazine's sections: their names, descriptions and order, and
 * which are on the homepage.
 */
import { inHomepageOrder, isBuiltIn } from "../repo/sections";
import { slugify } from "../repo/paths";
import type { Section } from "../repo/types";
import { isInNavigation, listArticles, readSections, saveSections, type SectionDraft } from "../lib/content";
import { useWorkspace } from "../lib/hooks";
import type { Workspace } from "../lib/workspace";
import { ConfigEditor } from "../components/ConfigEditor";
import { Field, ItemButtons } from "../components/fields";

/** The saved sections, in the order the site lists them. */
function readDrafts(ws: Workspace): SectionDraft[] {
  return inHomepageOrder(readSections(ws)).map((section) => ({ originalName: section.name, section }));
}

const NEW_SECTION: SectionDraft = { originalName: null, section: { name: "", slug: "", description: "", homepageOrder: 1 } };

export function SectionsPage() {
  return (
    <ConfigEditor
      title="Sections"
      read={readDrafts}
      save={saveSections}
      notes={[
        "The order of sections here matches the order on the homepage and in all spreads.",
        "Renaming a section updates its articles and the top navigation. To add a section to the navigation, use Config → Navigation.",
      ]}
    >
      {(drafts, setDrafts) => (
        <div className="stack">
          {drafts.map((draft, i) => (
            <SectionBox key={i} drafts={drafts} index={i} onChange={setDrafts} draft={draft} />
          ))}
          <div>
            <button type="button" className="btn btn-sm" onClick={() => setDrafts([...drafts, NEW_SECTION])}>
              Add section
            </button>
          </div>
        </div>
      )}
    </ConfigEditor>
  );
}

function SectionBox({
  draft: { originalName, section },
  drafts,
  index,
  onChange,
}: {
  draft: SectionDraft;
  drafts: SectionDraft[];
  index: number;
  onChange: (drafts: SectionDraft[]) => void;
}) {
  const ws = useWorkspace();
  const isNew = originalName === null;
  const builtIn = !isNew && isBuiltIn({ ...section, name: originalName });
  const articles = isNew ? 0 : listArticles(ws).filter((article) => article.frontmatter?.section === originalName).length;
  const set = (change: Partial<Section>) => onChange(drafts.with(index, { originalName, section: { ...section, ...change } }));

  let keep: string | undefined;
  if (builtIn) keep = "The site's code depends on this section";
  else if (!isNew && isInNavigation(ws, section)) keep = "Remove it from the navigation first";
  else if (articles > 0) keep = "Move its articles to another section first";

  return (
    <div className="item-box">
      <div className="item-row">
        <input
          className="input item-name"
          aria-label="Name"
          placeholder="Name"
          value={section.name}
          disabled={builtIn}
          title={builtIn ? "The site's code refers to this section by name" : undefined}
          onChange={(e) => {
            const name = e.target.value;
            // A new section's slug follows its name until it's edited.
            const follows = isNew && section.slug === slugify(section.name);
            set(follows ? { name, slug: slugify(name) } : { name });
          }}
        />
        <ItemButtons items={drafts} index={index} onChange={onChange} label={section.name || "section"} keep={keep} />
      </div>
      <div className="item-fields">
        {isNew && (
          <Field label="Slug" hint={<span className="mono">/sections/{section.slug}</span>}>
            <input
              className="input input-mono"
              value={section.slug}
              onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })}
            />
          </Field>
        )}
        <Field label="Description">
          <textarea className="textarea" rows={2} value={section.description} onChange={(e) => set({ description: e.target.value })} />
        </Field>
        <div className="item-row">
          <label className="checkbox" style={{ flex: 1 }}>
            <input
              type="checkbox"
              checked={section.homepageOrder >= 0}
              onChange={(e) => set({ homepageOrder: e.target.checked ? 1 : -1 })}
            />
            Show on the homepage
          </label>
          {!isNew && (
            <span className="hint">
              <span className="mono">/sections/{section.slug}</span>
              {!section.customPage && ` · ${articles} article${articles === 1 ? "" : "s"}`}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
