import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";

import { LanguageSwitcher } from "@/components/layout/LanguageSwitcher";
import {
  registerLocaleSwitchStateProvider,
  registerLocaleSwitchStateRestorer,
  clearLocaleSwitchSnapshot,
} from "@/i18n/localeSwitchPreservation";
import { LocaleProvider } from "@/i18n/LocaleProvider";

import enMessages from "@/messages/en.json";

const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh,
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

function setScroll(y: number) {
  Object.defineProperty(window, "scrollY", { configurable: true, value: y });
}

const cleanups: Array<() => void> = [];

beforeEach(() => {
  refresh.mockClear();
  window.history.replaceState({}, "", "/marketplace?categories=technology&riskTiers=A");
  setScroll(640);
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

describe("LanguageSwitcher locale state preservation", () => {
  it("restores filters and scroll after the refresh transition settles", async () => {
    const user = userEvent.setup();
    const unregisterProvider = registerLocaleSwitchStateProvider(() => ({
      search: "?categories=technology&riskTiers=A&q=live-query",
    }));
    const restorer = vi.fn();
    const unregisterRestorer = registerLocaleSwitchStateRestorer(restorer);
    cleanups.push(unregisterProvider, unregisterRestorer);

    // Simulate router.refresh() dropping the URL query and scroll position.
    refresh.mockImplementation(() => {
      window.history.replaceState({}, "", "/marketplace");
      setScroll(0);
    });

    render(
      <LocaleProvider
        allMessages={{ en: enMessages, es: enMessages, ar: enMessages, "pt-BR": enMessages }}
        initialLocale="en"
      >
        <LanguageSwitcher />
      </LocaleProvider>
    );

    await user.click(document.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!);
    const listbox = screen.getByRole("listbox");
    await user.click(within(listbox).getByRole("option", { name: "Español" }));

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(restorer).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe(
      "?categories=technology&riskTiers=A&q=live-query"
    );
    expect(window.scrollTo).toHaveBeenCalledWith({
      left: 0,
      top: 640,
      behavior: "auto",
    });
  });

  it("does not capture or restore when re-selecting the active locale", async () => {
    const user = userEvent.setup();
    const restorer = vi.fn();
    const unregisterRestorer = registerLocaleSwitchStateRestorer(restorer);
    cleanups.push(unregisterRestorer);

    render(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <LanguageSwitcher />
      </NextIntlClientProvider>
    );

    await user.click(document.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!);
    await user.click(
      within(screen.getByRole("listbox")).getByRole("option", { name: "English" })
    );

    expect(restorer).not.toHaveBeenCalled();
    expect(window.scrollTo).not.toHaveBeenCalled();
  });
});
