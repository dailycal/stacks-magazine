/**
 * React hooks over the workspace and the rest of the app's state.
 */
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { useBlocker } from "react-router";
import { isExternalUrl, splitPath } from "../repo/paths";
import type { Session } from "./auth";
import { repoImageUrl } from "./repo";
import { blobObjectUrl, isUploadSrc, uploadBlobId } from "./uploads";
import { workspace, type Workspace } from "./workspace";

/**
 * The workspace, re-rendering the component whenever it changes (a save,
 * discard, push or refresh).
 */
export function useWorkspace(): Workspace {
  useSyncExternalStore(workspace.subscribe, () => workspace.version);
  return workspace;
}

/** The signed-in editor and their GitHub client. */
export const SessionContext = createContext<(Session & { signOut: () => void }) | null>(null);

export function useSession(): Session & { signOut: () => void } {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession() outside of SessionContext");
  return session;
}

/**
 * A URL that displays an image source: an external URL as-is, an unsaved
 * upload from browser storage, or a repo file (a draft upload, or committed,
 * downloaded from GitHub).
 * @param src A repo path, external URL, or upload placeholder.
 * @returns The URL, undefined while loading, or null if the file doesn't exist.
 */
export function useImageUrl(src: string | null | undefined): string | null | undefined {
  const ws = useWorkspace();
  const { github } = useSession();
  const [resolved, setResolved] = useState<{ key: string; url: string | null } | null>(null);

  // Work out where the bytes come from; external URLs resolve immediately.
  let immediate: string | null | undefined;
  let load: (() => Promise<string | null>) | null = null;
  let key = "";
  if (!src) {
    immediate = null;
  } else if (isExternalUrl(src) && !isUploadSrc(src)) {
    immediate = src;
  } else if (isUploadSrc(src)) {
    const blobId = uploadBlobId(src);
    key = `blob:${blobId}`;
    load = () => blobObjectUrl(blobId);
  } else {
    const source = ws.source(src);
    if (!source) {
      immediate = null;
    } else if (source.type === "repo") {
      key = `repo:${source.sha}`;
      load = () => repoImageUrl(github, source.sha, splitPath(src)[1]);
    } else {
      key = `blob:${source.blobId}`;
      const blobId = source.blobId;
      load = () => blobObjectUrl(blobId);
    }
  }

  useEffect(() => {
    if (!load) return;
    let cancelled = false;
    load()
      .then((url) => !cancelled && setResolved({ key, url }))
      .catch(() => !cancelled && setResolved({ key, url: null }));
    return () => {
      cancelled = true;
    };
    // `load` is rebuilt every render; `key` identifies what it loads.
  }, [key]);

  if (!load) return immediate;
  return resolved?.key === key ? resolved.url : undefined;
}

/**
 * Warns before leaving an editor with unsaved edits: in-app navigation shows a
 * confirm, and closing/reloading the tab triggers the browser's prompt.
 * @param dirty Whether there are unsaved edits.
 */
export function useUnsavedGuard(dirty: boolean) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);

  useEffect(() => {
    if (blocker.state !== "blocked") return;
    if (window.confirm("You have unsaved edits. Leave without saving them?")) blocker.proceed();
    else blocker.reset();
  }, [blocker]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}
