/**
 * Locale switch state preservation.
 *
 * Switching locale triggers a client state update plus `router.refresh()`,
 * which re-renders server components. On routes with client-owned state such as
 * marketplace filters, the URL can briefly lag behind debounced store state and
 * the browser may lose its scroll offset while the refreshed tree settles.
 *
 * This module captures a lightweight snapshot immediately before the switch
 * and restores it once the refresh transition completes:
 *  - URL pathname, query string and scroll offset
 *  - live client state supplied by registered providers (e.g. un-debounced
 *    marketplace filters)
 *
 * Snapshot persistence uses sessionStorage when available so a degraded /
 * slow refresh that remounts the tree can still recover the last state. Storage
 * failures (private mode, quota, disabled storage) are ignored gracefully.
 */

export const LOCALE_SWITCH_SNAPSHOT_KEY = "kora-locale-switch-snapshot";
export const LOCALE_SWITCH_SNAPSHOT_VERSION = 1 as const;

export interface LocaleSwitchSnapshot {
  version: typeof LOCALE_SWITCH_SNAPSHOT_VERSION;
  pathname: string;
  search: string;
  scrollX: number;
  scrollY: number;
  capturedAt: number;
}

export type LocaleSwitchStateProvider = (
  snapshot: LocaleSwitchSnapshot
) => Partial<Pick<LocaleSwitchSnapshot, "search">> | void;

export type LocaleSwitchStateRestorer = (snapshot: LocaleSwitchSnapshot) => void;

const providers = new Set<LocaleSwitchStateProvider>();
const restorers = new Set<LocaleSwitchStateRestorer>();

/** Register a provider that can override snapshot fields with live client state. */
export function registerLocaleSwitchStateProvider(
  provider: LocaleSwitchStateProvider
): () => void {
  providers.add(provider);
  return () => {
    providers.delete(provider);
  };
}

/** Register a callback that re-applies snapshot state to a client store. */
export function registerLocaleSwitchStateRestorer(
  restorer: LocaleSwitchStateRestorer
): () => void {
  restorers.add(restorer);
  return () => {
    restorers.delete(restorer);
  };
}

function canUseWindow(): boolean {
  return typeof window !== "undefined" && typeof window.location !== "undefined";
}

function readSessionSnapshot(): LocaleSwitchSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage?.getItem(LOCALE_SWITCH_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocaleSwitchSnapshot> | null;
    if (
      !parsed ||
      parsed.version !== LOCALE_SWITCH_SNAPSHOT_VERSION ||
      typeof parsed.pathname !== "string" ||
      typeof parsed.search !== "string" ||
      typeof parsed.scrollX !== "number" ||
      typeof parsed.scrollY !== "number"
    ) {
      return null;
    }
    return {
      version: LOCALE_SWITCH_SNAPSHOT_VERSION,
      pathname: parsed.pathname,
      search: parsed.search,
      scrollX: parsed.scrollX,
      scrollY: parsed.scrollY,
      capturedAt: typeof parsed.capturedAt === "number" ? parsed.capturedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

function writeSessionSnapshot(snapshot: LocaleSwitchSnapshot): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage?.setItem(LOCALE_SWITCH_SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    // Storage may be unavailable (private mode / disabled) — in-memory ref
    // still restores state within the same document.
  }
}

export function clearLocaleSwitchSnapshot(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage?.removeItem(LOCALE_SWITCH_SNAPSHOT_KEY);
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Capture the current route, live query string and scroll position.
 * Returns null outside the browser (SSR) or if the provider hooks throw.
 */
export function captureLocaleSwitchSnapshot(): LocaleSwitchSnapshot | null {
  if (!canUseWindow()) return null;

  const snapshot: LocaleSwitchSnapshot = {
    version: LOCALE_SWITCH_SNAPSHOT_VERSION,
    pathname: window.location.pathname,
    search: window.location.search,
    scrollX: typeof window.scrollX === "number" ? window.scrollX : 0,
    scrollY: typeof window.scrollY === "number" ? window.scrollY : 0,
    capturedAt: Date.now(),
  };

  for (const provider of Array.from(providers)) {
    try {
      const patch = provider(snapshot);
      if (patch && typeof patch.search === "string") {
        snapshot.search = patch.search;
      }
    } catch {
      // A broken provider must not abort a locale switch.
    }
  }

  writeSessionSnapshot(snapshot);
  return snapshot;
}

/**
 * Restore a captured snapshot after the refresh transition settles.
 *
 * Returns false when there is no browser, the snapshot is missing, or the user
 * navigated to a different pathname while the locale switch was in flight.
 */
export function restoreLocaleSwitchSnapshot(
  snapshot: LocaleSwitchSnapshot | null | undefined
): boolean {
  if (!snapshot || !canUseWindow()) return false;

  if (window.location.pathname !== snapshot.pathname) {
    clearLocaleSwitchSnapshot();
    return false;
  }

  if (window.location.search !== snapshot.search) {
    try {
      const target = `${snapshot.pathname}${snapshot.search}${window.location.hash}`;
      window.history.replaceState(window.history.state, "", target);
    } catch {
      // History API can reject malformed URLs — restorers still run below.
    }
  }

  for (const restorer of Array.from(restorers)) {
    try {
      restorer(snapshot);
    } catch {
      // A broken restorer must not block scroll restoration.
    }
  }

  const applyScroll = () => {
    try {
      window.scrollTo({ left: snapshot.scrollX, top: snapshot.scrollY, behavior: "auto" });
    } catch {
      // Some embedded webviews do not implement scrollTo.
    }
  };

  applyScroll();
  if (typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(applyScroll);
    });
  }

  clearLocaleSwitchSnapshot();
  return true;
}

/** Read the last persisted snapshot, if any (for remount recovery). */
export function readLocaleSwitchSnapshot(): LocaleSwitchSnapshot | null {
  return readSessionSnapshot();
}
