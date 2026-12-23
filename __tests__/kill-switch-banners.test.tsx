/**
 * Tests for FeatureFlagKillSwitchBanner and MutationKillSwitchBanner (#1359).
 *
 * These banners are the user-facing signal that writes are disabled.
 * Covers:
 *  - FeatureFlagKillSwitchBanner: always renders with correct role, text, and
 *    testid for every flag; className prop is forwarded; AlertTriangle icon is
 *    present and aria-hidden.
 *  - MutationKillSwitchBanner: renders nothing when the flag is on; renders the
 *    full banner (role, title, description, PauseCircle icon) when the flag is
 *    off; re-hides if the flag flips back on; works for multiple flags.
 */

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import en from "@/messages/en.json";

// ── Mocks ─────────────────────────────────────────────────────────────────────

// Control useFeatureFlag without touching localStorage or env vars.
const mockUseFeatureFlag = vi.fn<[string], boolean>();

vi.mock("@/lib/featureFlags", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/featureFlags")>();
  return {
    ...actual,
    useFeatureFlag: (flag: string) => mockUseFeatureFlag(flag),
  };
});

// ── Helpers ───────────────────────────────────────────────────────────────────

function wrap(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      {ui}
    </NextIntlClientProvider>
  );
}

// Lazily import the components after mocks are registered so they pick up the
// mock of useFeatureFlag.
const { FeatureFlagKillSwitchBanner } = await import(
  "@/components/marketplace/FeatureFlagKillSwitchBanner"
);
const { MutationKillSwitchBanner } = await import(
  "@/components/marketplace/MutationKillSwitchBanner"
);

// ── FeatureFlagKillSwitchBanner ───────────────────────────────────────────────

describe("FeatureFlagKillSwitchBanner", () => {
  it("renders a status region with the correct role and aria-live", () => {
    wrap(<FeatureFlagKillSwitchBanner flag="comparison" />);

    const banner = screen.getByRole("status");
    expect(banner).toHaveAttribute("aria-live", "polite");
  });

  it("sets data-testid to kill-switch-banner-<flag>", () => {
    wrap(<FeatureFlagKillSwitchBanner flag="comparison" />);

    expect(
      screen.getByTestId("kill-switch-banner-comparison")
    ).toBeInTheDocument();
  });

  it("includes the flag name in the displayed message", () => {
    wrap(<FeatureFlagKillSwitchBanner flag="comparison" />);

    expect(
      screen.getByText(/comparison/i)
    ).toBeInTheDocument();
  });

  it("renders the alert icon with aria-hidden", () => {
    const { container } = wrap(<FeatureFlagKillSwitchBanner flag="comparison" />);

    // lucide renders an svg; aria-hidden keeps it decorative
    const icon = container.querySelector("svg");
    expect(icon).not.toBeNull();
    expect(icon).toHaveAttribute("aria-hidden", "true");
  });

  it("forwards an extra className to the wrapper", () => {
    wrap(
      <FeatureFlagKillSwitchBanner flag="comparison" className="extra-class" />
    );

    const banner = screen.getByRole("status");
    expect(banner.className).toContain("extra-class");
  });

  it("renders without a className when the prop is omitted", () => {
    // Should not throw and should not add an undefined class.
    wrap(<FeatureFlagKillSwitchBanner flag="comparison" />);

    const banner = screen.getByRole("status");
    expect(banner.className).not.toContain("undefined");
  });

  it.each([
    "mock-data",
    "devtools",
    "comparison",
    "batch-actions",
    "secondary-market",
    "hw-wallet-signing",
  ] as const)(
    "uses flag-specific data-testid for flag '%s'",
    (flag) => {
      wrap(<FeatureFlagKillSwitchBanner flag={flag} />);

      expect(
        screen.getByTestId(`kill-switch-banner-${flag}`)
      ).toBeInTheDocument();
    }
  );
});

// ── MutationKillSwitchBanner ──────────────────────────────────────────────────

describe("MutationKillSwitchBanner", () => {
  beforeEach(() => {
    mockUseFeatureFlag.mockReturnValue(false);
  });

  describe("when the flag is disabled", () => {
    it("renders a status region with role and aria-live", () => {
      wrap(<MutationKillSwitchBanner flag="secondary-market" />);

      const banner = screen.getByRole("status");
      expect(banner).toHaveAttribute("aria-live", "polite");
    });

    it("displays the kill-switch title from i18n", () => {
      wrap(<MutationKillSwitchBanner flag="secondary-market" />);

      expect(
        screen.getByText(en.killSwitch.title)
      ).toBeInTheDocument();
    });

    it("displays the kill-switch description from i18n", () => {
      wrap(<MutationKillSwitchBanner flag="secondary-market" />);

      expect(
        screen.getByText(en.killSwitch.description)
      ).toBeInTheDocument();
    });

    it("renders the pause icon with aria-hidden", () => {
      const { container } = wrap(
        <MutationKillSwitchBanner flag="secondary-market" />
      );

      const icon = container.querySelector("svg");
      expect(icon).not.toBeNull();
      expect(icon).toHaveAttribute("aria-hidden", "true");
    });

    it.each([
      "batch-actions",
      "secondary-market",
      "kyb-mint-gate",
      "hw-wallet-signing",
    ] as const)(
      "renders the banner for flag '%s' when it is off",
      (flag) => {
        mockUseFeatureFlag.mockReturnValue(false);
        wrap(<MutationKillSwitchBanner flag={flag} />);

        expect(screen.getByRole("status")).toBeInTheDocument();
        expect(screen.getByText(en.killSwitch.title)).toBeInTheDocument();
      }
    );
  });

  describe("when the flag is enabled", () => {
    beforeEach(() => {
      mockUseFeatureFlag.mockReturnValue(true);
    });

    it("renders nothing", () => {
      const { container } = wrap(
        <MutationKillSwitchBanner flag="secondary-market" />
      );

      expect(container.firstChild).toBeNull();
    });

    it("does not render a status region", () => {
      wrap(<MutationKillSwitchBanner flag="secondary-market" />);

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("does not render the kill-switch title", () => {
      wrap(<MutationKillSwitchBanner flag="secondary-market" />);

      expect(
        screen.queryByText(en.killSwitch.title)
      ).not.toBeInTheDocument();
    });
  });

  describe("reactivity", () => {
    it("hides after the flag flips from off to on", () => {
      mockUseFeatureFlag.mockReturnValue(false);
      const { rerender } = wrap(
        <MutationKillSwitchBanner flag="secondary-market" />
      );

      expect(screen.getByRole("status")).toBeInTheDocument();

      mockUseFeatureFlag.mockReturnValue(true);
      act(() => {
        rerender(
          <NextIntlClientProvider locale="en" messages={en}>
            <MutationKillSwitchBanner flag="secondary-market" />
          </NextIntlClientProvider>
        );
      });

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("shows after the flag flips from on to off", () => {
      mockUseFeatureFlag.mockReturnValue(true);
      const { rerender } = wrap(
        <MutationKillSwitchBanner flag="secondary-market" />
      );

      expect(screen.queryByRole("status")).not.toBeInTheDocument();

      mockUseFeatureFlag.mockReturnValue(false);
      act(() => {
        rerender(
          <NextIntlClientProvider locale="en" messages={en}>
            <MutationKillSwitchBanner flag="secondary-market" />
          </NextIntlClientProvider>
        );
      });

      expect(screen.getByRole("status")).toBeInTheDocument();
    });
  });
});
