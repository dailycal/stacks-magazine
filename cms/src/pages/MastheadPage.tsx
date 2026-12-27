/**
 * Editing the About page's masthead: who holds each role, section by section.
 * The sections themselves (and their headings) are set in the site's
 * src/config/masthead.ts.
 */
import type { MastheadEntry, MastheadPerson } from "../repo/types";
import { readMasthead, saveMasthead } from "../lib/content";
import { ConfigEditor } from "../components/ConfigEditor";
import { ItemButtons } from "../components/fields";

export function MastheadPage() {
  return (
    <ConfigEditor title="Masthead" read={readMasthead} save={saveMasthead}>
      {(masthead, setMasthead) =>
        Object.entries(masthead).map(([key, section]) => (
          <section className="panel" key={key}>
            {/* The first section has no heading on the site, so it goes by its key ("staff"). */}
            <h2 className="section-heading">{section.heading ?? key}</h2>
            <EntryList
              entries={section.entries}
              onChange={(entries) => setMasthead({ ...masthead, [key]: { ...section, entries } })}
            />
          </section>
        ))
      }
    </ConfigEditor>
  );
}

/** A section's roles. */
function EntryList({ entries, onChange }: { entries: MastheadEntry[]; onChange: (entries: MastheadEntry[]) => void }) {
  return (
    <div className="stack">
      {entries.map((entry, i) => {
        const set = (change: Partial<MastheadEntry>) => onChange(entries.with(i, { ...entry, ...change }));
        return (
          <div className="item-box" key={i}>
            <div className="item-row">
              <input
                className="input item-name"
                aria-label="Role"
                placeholder="Role"
                value={entry.role}
                onChange={(e) => set({ role: e.target.value })}
              />
              <ItemButtons items={entries} index={i} onChange={onChange} label={entry.role || "role"} />
            </div>
            <PeopleList people={entry.people} onChange={(people) => set({ people })} />
          </div>
        );
      })}
      <div>
        <button type="button" className="btn btn-sm" onClick={() => onChange([...entries, { role: "", people: [{ name: "" }] }])}>
          Add role
        </button>
      </div>
    </div>
  );
}

/** The people in a role. */
function PeopleList({ people, onChange }: { people: MastheadPerson[]; onChange: (people: MastheadPerson[]) => void }) {
  return (
    <div className="masthead-people">
      {people.map((person, i) => (
        <div className="item-row" key={i}>
          <input
            className="input"
            aria-label="Name"
            placeholder="Name"
            value={person.name}
            onChange={(e) => onChange(people.with(i, { ...person, name: e.target.value }))}
          />
          <input
            className="input"
            type="url"
            aria-label="Link (optional)"
            placeholder="Link (optional)"
            value={person.url ?? ""}
            onChange={(e) => {
              const { url: _, ...rest } = person;
              onChange(people.with(i, e.target.value ? { ...rest, url: e.target.value } : rest));
            }}
          />
          <ItemButtons items={people} index={i} onChange={onChange} label={person.name || "person"} />
        </div>
      ))}
      <div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange([...people, { name: "" }])}>
          Add person
        </button>
      </div>
    </div>
  );
}
