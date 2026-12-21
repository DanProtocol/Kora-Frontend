import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  LOCALE_SWITCH_SNAPSHOT_KEY,
  LOCALE_SWITCH_SNAPSHOT_VERSION,
  captureLocaleSwitchSnapshot,
  restoreLocaleSwitchSnapshot,
  registerLocaleSwitchStateProvider,
  registerLocaleSwitchStateRestorer,
  clearLocaleSwitchSnapshot,
  readLocaleSwitchSnapshot,
} from "@/i18n/localeSwitchPreservation";

function setScroll(x: number, y: number) {
  Object.defineProperty(window, "scrollX", { configurable: true, value: x });
  Object.defineProperty(window, "scrollY", { configurable: true, value: y });
}

const cleanups: Array<() => void> = [];

beforeEach(() => {
  window.history.replaceState({}, "", "/marketplace?categories=technology&sortBy=apr_desc");
  setScroll(0, 480);
  clearLocaleSwitchSnapshot();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
});

afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn());
  vi.restoreAllMocks();
  clearLocaleSwitchSnapshot();
});

describe("localeSwitchPreservation", () => {
  it("captures pathname, search, scroll and applies provider overrides", () => {
    const unregister = registerLocaleSwitchStateProvider((snapshot) => ({
      search: `${snapshot.search}&q=live`,
    }));
    cleanups.push(unregister);

    const snapshot = captureLocaleSwitchSnapshot();

    expect(snapshot).not.toBeNull();
    expect(snapshot?.version).toBe(LOCALE_SWITCH_SNAPSHOT_VERSION);
    expect(snapshot?.pathname).toBe("/marketplace");
    expect(snapshot?.search).toBe("?categories=technology&sortBy=apr_desc&q=live");
    expect(snapshot?.scrollX).toBe(0);
    expect(snapshot?.scrollY).toBe(480);
    expect(readLocaleSwitchSnapshot()).toEqual(snapshot);
  });

  it("ignores providers that throw and still captures the snapshot", () => {
    const unregisterBad = registerLocaleSwitchStateProvider(() => {
      throw new Error("provider failed");
    });
    const unregisterGood = registerLocaleSwitchStateProvider(() => ({ search: "?q=ok" }));
    cleanups.push(unregisterBad, unregisterGood);

    const snapshot = captureLocaleSwitchSnapshot();
    expect(snapshot?.search).toBe("?q=ok");
  });

  it("restores URL, invokes restorers and scroll offset then clears storage", () => {
    const restorer = vi.fn();
    const unregister = registerLocaleSwitchStateRestorer(restorer);
    cleanups.push(unregister);

    const snapshot = captureLocaleSwitchSnapshot()!;
    window.history.replaceState({}, "", "/marketplace?categories=dropped");
    window.sessionStorage.setItem(
      LOCALE_SWITCH_SNAPSHOT_KEY,
      JSON.stringify(snapshot)
    );

    const restored = restoreLocaleSwitchSnapshot(snapshot);

    expect(restored).toBe(true);
    expect(window.location.search).toBe("?categories=technology&sortBy=apr_desc");
    expect(restorer).toHaveBeenCalledTimes(1);
    expect(restorer).toHaveBeenCalledWith(snapshot);
    expect(window.scrollTo).toHaveBeenCalledWith({
      left: 0,
      top: 480,
      behavior: "auto",
    });
    expect(readLocaleSwitchSnapshot()).toBeNull();
  });

  it("does not restore when the user navigated to a different pathname", () => {
    const restorer = vi.fn();
    const unregister = registerLocaleSwitchStateRestorer(restorer);
    cleanups.push(unregister);

    const snapshot = captureLocaleSwitchSnapshot()!;
    window.history.replaceState({}, "", "/dashboard/investor?tab=positions");
    window.sessionStorage.setItem(LOCALE_SWITCH_SNAPSHOT_KEY, JSON.stringify(snapshot));

    expect(restoreLocaleSwitchSnapshot(snapshot)).toBe(false);
    expect(restorer).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/dashboard/investor");
    expect(window.location.search).toBe("?tab=positions");
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(readLocaleSwitchSnapshot()).toBeNull();
  });

  it("handles unavailable sessionStorage without throwing", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });

    const snapshot = captureLocaleSwitchSnapshot();
    expect(snapshot?.pathname).toBe("/marketplace");
    expect(readLocaleSwitchSnapshot()).toBeNull();
    expect(restoreLocaleSwitchSnapshot(snapshot)).toBe(true);
    expect(window.location.search).toBe("?categories=technology&sortBy=apr_desc");
  });

  it("rejects corrupted or wrong-version persisted snapshots", () => {
    window.sessionStorage.setItem(LOCALE_SWITCH_SNAPSHOT_KEY, "{not-json");
    expect(readLocaleSwitchSnapshot()).toBeNull();

    window.sessionStorage.setItem(
      LOCALE_SWITCH_SNAPSHOT_KEY,
      JSON.stringify({
        version: 999,
        pathname: "/marketplace",
        search: "",
        scrollX: 0,
        scrollY: 10,
        capturedAt: Date.now(),
      })
    );
    expect(readLocaleSwitchSnapshot()).toBeNull();
  });

  it("returns false outside a browser-like snapshot", () => {
    expect(restoreLocaleSwitchSnapshot(null)).toBe(false);
  });
});
