/**
 * Editing the site's redirects: old paths and where they lead, in groups that
 * are comments in public/_redirects.
 */
import { addGroup, isDeadEnd, isRaw, isWildcard, type Redirect, type RedirectEntry, type RedirectGroup } from "../repo/redirects";
import { pageUrls } from "../repo/pages";
import { readRedirects, saveRedirects } from "../lib/content";
import { useWorkspace } from "../lib/hooks";
import { ConfigEditor } from "../components/ConfigEditor";

const NEW_REDIRECT: Redirect = { from: "", to: "", permanent: true };

export function RedirectsPage() {
  const ws = useWorkspace();
  const pages = pageUrls(ws);
  return (
    <ConfigEditor
      title="Redirects"
      read={readRedirects}
      save={saveRedirects}
      notes={[
        <>
          End a path with <span className="mono">/*</span> to redirect everything under it, and use{" "}
          <span className="mono">:splat</span> in the new URL for the rest of the address. These are kept at the end of the
          file. Moving a published article, issue or cartoon adds its redirect for you.
        </>,
      ]}
    >
      {(groups, setGroups) => (
        <div className="stack">
          {groups.map(
            (group, i) =>
              !group.note && (
                <GroupBox key={i} group={group} groups={groups} pages={pages} onChange={(next) => setGroups(groups.with(i, next))} />
              ),
          )}
          <div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setGroups(addGroup(groups, { comment: "", entries: [NEW_REDIRECT] }))}
            >
              Add group
            </button>
          </div>
        </div>
      )}
    </ConfigEditor>
  );
}

function GroupBox({
  group,
  groups,
  pages,
  onChange,
}: {
  group: RedirectGroup;
  groups: RedirectGroup[];
  pages: Set<string>;
  onChange: (group: RedirectGroup) => void;
}) {
  const { comment, entries } = group;
  const setEntries = (next: RedirectEntry[]) => onChange({ ...group, entries: next });

  return (
    <div className="item-box">
      <textarea
        className="textarea item-name"
        aria-label="Group name"
        placeholder="Group name (a comment in the file)"
        rows={Math.max(1, Math.ceil(comment.length / 75))}
        value={comment}
        onChange={(e) => onChange({ ...group, comment: e.target.value })}
      />
      <div className="redirects">
        {entries.map((entry, i) => {
          const remove = () => setEntries(entries.toSpliced(i, 1));
          if (isRaw(entry)) {
            return (
              <div key={i} className="hint mono redirect-raw" title="The CMS can't edit this line, and keeps it as it is">
                {entry.raw}
              </div>
            );
          }
          const set = (change: Partial<Redirect>) => setEntries(entries.with(i, { ...entry, ...change }));
          return (
            <div key={i}>
              <div className="item-row">
                <input
                  className="input input-mono"
                  aria-label="Original path"
                  placeholder="/old-path"
                  value={entry.from}
                  title={entry.from}
                  onChange={(e) => set({ from: e.target.value })}
                />
                <span aria-hidden>→</span>
                <input
                  className="input input-mono"
                  aria-label="New URL"
                  placeholder="/new-path/ or https://…"
                  value={entry.to}
                  title={entry.to}
                  onChange={(e) => set({ to: e.target.value })}
                />
                <label className="checkbox" title="Permanent (301): browsers and search engines remember it. Otherwise temporary (302).">
                  <input type="checkbox" checked={entry.permanent} onChange={(e) => set({ permanent: e.target.checked })} />
                  Permanent
                </label>
                <button type="button" className="btn btn-ghost btn-danger btn-sm" aria-label={`Remove ${entry.from || "redirect"}`} onClick={remove}>
                  Remove
                </button>
              </div>
              {entry.to && !isWildcard(entry.from) && isDeadEnd(entry, groups, pages) && (
                <span className="hint">There's no page at {entry.to}.</span>
              )}
            </div>
          );
        })}
        <div>
          <button type="button" className="btn btn-sm" onClick={() => setEntries([...entries, NEW_REDIRECT])}>
            Add redirect
          </button>
        </div>
      </div>
    </div>
  );
}
