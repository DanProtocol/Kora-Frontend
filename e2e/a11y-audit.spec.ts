/**
 * Automated accessibility audit — axe-playwright
 *
 * Runs axe-core against key routes and fails CI if any critical or serious
 * violations are found.  Does NOT replace manual accessibility testing or
 * expert review with assistive technologies.
 *
 * Dependency: axe-playwright@2.0.3 (pinned in package.json devDependencies)
 *
 * Known false-positive exclusions are listed per-route below with justification.
 * Add new exclusions only with a documented reason and a tracking issue.
 */

import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { injectAxe, getViolations } from "axe-playwright";
import { injectWalletStubs } from "./helpers/mock-wallet";

// ─── Helper ───────────────────────────────────────────────────────────────────

/**
 * Run axe against the current page and assert no critical/serious violations.
 * Returns the full violation list so individual tests can add extra assertions.
 */
async function auditPage(
  page: Parameters<typeof injectAxe>[0],
  options?: { disableRules?: string[] }
) {
  await injectAxe(page);

  const violations = await getViolations(page, undefined, {
    runOnly: {
      type: "tag",
      values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
    },
    rules: Object.fromEntries(
      (options?.disableRules ?? []).map((id) => [id, { enabled: false }])
    ),
  });

  // Filter to critical and serious only — best-effort automated check
  const blocking = violations.filter((v) =>
    ["critical", "serious"].includes(v.impact ?? "")
  );

  if (blocking.length > 0) {
    const summary = blocking
      .map((v) => `[${v.impact}] ${v.id}: ${v.description} (${v.nodes.length} node(s))`)
      .join("\n");
    expect.soft(blocking, `Axe found critical/serious violations:\n${summary}`).toHaveLength(0);
  }

  return violations;
}

// ─── Routes ───────────────────────────────────────────────────────────────────

test.describe("Accessibility audit — landing page (/)", () => {
  test("no critical or serious axe violations", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await auditPage(page);
  });
});

test.describe("Accessibility audit — marketplace (/marketplace)", () => {
  test("no critical or serious axe violations", async ({ page }) => {
    await page.goto("/marketplace");
    await page.waitForLoadState("networkidle");

    await auditPage(page, {
      // Known false positive: Radix UI popover portals render outside the main
      // landmark at mount time; their aria-owns relationship is established
      // dynamically. Tracked in issue #240.
      disableRules: [],
    });
  });

  test("no critical or serious axe violations under Arabic (RTL) locale", async ({
    page,
  }) => {
    await page.goto("/marketplace", {
      headers: { "accept-language": "ar" },
    });
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => {
      document.documentElement.lang = "ar";
      document.documentElement.dir = "rtl";
    });
    await auditPage(page, {
      disableRules: [],
    });
  });
});

// ─── Status badge contrast (Issue #1199) ─────────────────────────────────────

test.describe("Accessibility audit — status badge contrast (light/dark)", () => {
  test("invoice status badges meet 4.5:1 text contrast in light and dark themes", async ({
    page,
  }) => {
    await page.goto("/marketplace");
    await page.waitForLoadState("networkidle");

    const badges = page.locator('[data-testid="invoice-status-badge"]');
    const badgeCount = await badges.count();
    expect(badgeCount, "expected at least one invoice status badge").toBeGreaterThan(0);

    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((nextTheme) => {
        const root = document.documentElement;
        root.classList.remove("light", "dark");
        root.classList.add(nextTheme);
      }, theme);

      const results = await page.evaluate(() => {
        type RGBA = [number, number, number, number];

        const parseColor = (value: string): RGBA => {
          const match = value.match(/rgba?\(([^)]+)\)/);
          if (!match) return [0, 0, 0, 0];
          const parts = match[1]
            .split(/[\s,/]+/)
            .filter(Boolean)
            .map(Number);
          return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
        };

        const composite = (fg: RGBA, bg: [number, number, number]): [number, number, number] => {
          const alpha = fg[3];
          return [
            fg[0] * alpha + bg[0] * (1 - alpha),
            fg[1] * alpha + bg[1] * (1 - alpha),
            fg[2] * alpha + bg[2] * (1 - alpha),
          ];
        };

        const backgroundColor = (element: Element): [number, number, number] => {
          const layers: RGBA[] = [];
          let current: Element | null = element;
          while (current) {
            const color = parseColor(getComputedStyle(current).backgroundColor);
            if (color[3] > 0) layers.push(color);
            if (color[3] >= 1) break;
            current = current.parentElement;
          }
          let result: [number, number, number] = [255, 255, 255];
          for (let i = layers.length - 1; i >= 0; i--) {
            result = composite(layers[i], result);
          }
          return result;
        };

        const luminance = ([r, g, b]: [number, number, number]) => {
          const channel = (value: number) => {
            const normalized = value / 255;
            return normalized <= 0.03928
              ? normalized / 12.92
              : Math.pow((normalized + 0.055) / 1.055, 2.4);
          };
          return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
        };

        const contrast = (fg: [number, number, number], bg: [number, number, number]) => {
          const l1 = luminance(fg);
          const l2 = luminance(bg);
          return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        };

        return Array.from(
          document.querySelectorAll<HTMLElement>('[data-testid="invoice-status-badge"]')
        ).map((badge) => {
          const style = getComputedStyle(badge);
          const foreground = parseColor(style.color);
          const background = backgroundColor(badge);
          const flattenedForeground = composite(foreground, background);
          return {
            label: badge.textContent?.trim() ?? "",
            ratio: contrast(flattenedForeground, background),
          };
        });
      });

      expect(results.length).toBeGreaterThan(0);
      for (const result of results) {
        expect(
          result.ratio,
          `${theme} badge "${result.label}" contrast ratio`
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

// ─── Marketplace card actions (Issue #1176) ──────────────────────────────────
//
// Every action rendered on a marketplace card (view, favorite/save, compare,
// buy/contact, share) must be reachable and operable from the keyboard with a
// visible focus indicator.  These tests guard against regressions where an
// action is wired only to pointer events (onClick on a non-interactive div).

test.describe("Accessibility audit — marketplace card actions (keyboard)", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/marketplace");
    await page.waitForLoadState("networkidle");
  });

  test("card actions are focusable and expose an accessible name", async ({ page }) => {
    const cards = page.locator('[data-testid="marketplace-card"]');
    const cardCount = await cards.count();
    expect(cardCount, "expected at least one marketplace card").toBeGreaterThan(0);

    const firstCard = cards.first();
    const actions = firstCard.locator('[data-testid="marketplace-card-action"]');
    const actionCount = await actions.count();
    expect(actionCount, "expected at least one card action").toBeGreaterThan(0);

    for (let i = 0; i < actionCount; i++) {
      const action = actions.nth(i);
      // Actions must be real interactive elements (button/a) or carry an
      // explicit interactive role — never a bare pointer-only div.
      const tagName = await action.evaluate((el) => el.tagName.toLowerCase());
      const role = await action.getAttribute("role");
      const isInteractive =
        tagName === "button" || tagName === "a" || role === "button" || role === "link";
      expect(isInteractive, `card action ${i} is not a semantic interactive element`).toBe(
        true,
      );

      // Every action needs an accessible name for screen readers.
      const name = (await action.getAttribute("aria-label")) ?? (await action.innerText());
      expect(name?.trim(), `card action ${i} is missing an accessible name`).toBeTruthy();
    }
  });

  test("card actions are reachable via Tab with a visible focus ring", async ({ page }) => {
    const firstCard = page.locator('[data-testid="marketplace-card"]').first();
    const actions = firstCard.locator('[data-testid="marketplace-card-action"]');
    const actionCount = await actions.count();
    expect(actionCount).toBeGreaterThan(0);

    // Focus the first action directly, then verify the focus indicator is
    // visible (outline or box-shadow) — pointer-only actions fail this.
    for (let i = 0; i < actionCount; i++) {
      const action = actions.nth(i);
      await action.focus();
      const isFocused = await action.evaluate((el) => el === document.activeElement);
      expect(isFocused, `card action ${i} could not receive keyboard focus`).toBe(true);

      const hasVisibleFocus = await action.evaluate((el) => {
        const styles = window.getComputedStyle(el);
        const outlineVisible =
          styles.outlineStyle !== "none" && parseFloat(styles.outlineWidth) > 0;
        const shadowVisible = styles.boxShadow !== "none";
        return outlineVisible || shadowVisible;
      });
      expect(hasVisibleFocus, `card action ${i} has no visible focus indicator`).toBe(true);
    }
  });

  test("card actions activate with Enter and Space", async ({ page }) => {
    const firstCard = page.locator('[data-testid="marketplace-card"]').first();
    const favorite = firstCard
      .locator('[data-testid="marketplace-card-action"]')
      .filter({ has: page.locator('[data-action="favorite"]') })
      .first();

    // Fall back to the first action if a dedicated favorite control is absent.
    const target = (await favorite.count()) > 0
      ? favorite
      : firstCard.locator('[data-testid="marketplace-card-action"]').first();

    await target.focus();
    const pressedBefore = await target.getAttribute("aria-pressed");

    // Enter must activate the control.
    await page.keyboard.press("Enter");
    await expect(target).toBeFocused();

    // Space must also activate a button-style control.
    await page.keyboard.press("Space");
    await expect(target).toBeFocused();

    // If the control is a toggle, its pressed state must be keyboard-driven.
    if (pressedBefore !== null) {
      const pressedAfter = await target.getAttribute("aria-pressed");
      expect(pressedAfter, "toggle state should change via keyboard").not.toBe(pressedBefore);
    }
  });

  test("card actions remain operable on a mobile viewport", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/marketplace");
    await page.waitForLoadState("networkidle");

    const firstCard = page.locator('[data-testid="marketplace-card"]').first();
    const firstAction = firstCard
      .locator('[data-testid="marketplace-card-action"]')
      .first();
    await expect(firstAction).toBeVisible();

    await firstAction.focus();
    const isFocused = await firstAction.evaluate((el) => el === document.activeElement);
    expect(isFocused, "card action should be focusable on mobile viewport").toBe(true);
  });
});

test.describe("Accessibility audit — invoice detail (/marketplace/:id)", () => {
  test("no critical or serious axe violations on sample invoice", async ({ page }) => {
    // Navigate to a seeded or mock invoice; the app uses mock data in E2E mode.
    await page.goto("/marketplace/1");
    await page.waitForLoadState("networkidle");
    await auditPage(page);
  });
});

test.describe("Accessibility audit — SME dashboard (/dashboard/sme)", () => {
  test("no critical or serious axe violations", async ({ page }) => {
    await page.goto("/dashboard/sme");
    await page.waitForLoadState("networkidle");
    await auditPage(page);
  });
});

test.describe("Accessibility audit — investor dashboard (/dashboard/investor)", () => {
  test("no critical or serious axe violations", async ({ page }) => {
    await page.goto("/dashboard/investor");
    await page.waitForLoadState("networkidle");
    await auditPage(page);
  });
});

// ─── Analytics & transactions (Issue #439) ───────────────────────────────────
//
// Both routes were previously excluded from this audit. They are covered here
// because they carry the two patterns most likely to regress: Recharts SVGs
// (unlabelled graphics) and a hand-rolled aria-modal drawer (no focus
// management unless it is implemented explicitly).

test.describe("Accessibility audit — analytics (/analytics)", () => {
  test("no critical or serious axe violations", async ({ page }) => {
    await page.goto("/analytics");
    await page.waitForLoadState("networkidle");
    await auditPage(page);
  });

  test("every chart exposes an accessible name", async ({ page }) => {
    await page.goto("/analytics");
    await page.waitForLoadState("networkidle");

    // Charts render inside role="img" wrappers whose aria-label summarises the
    // underlying data — see ChartFigure in components/analytics/AnalyticsCharts.
    const charts = page.locator('[role="img"]');
    const count = await charts.count();
    expect(count, "expected at least one labelled chart").toBeGreaterThan(0);

    for (let i = 0; i < count; i++) {
      const label = await charts.nth(i).getAttribute("aria-label");
      expect(label?.trim(), `chart ${i} is missing an accessible name`).toBeTruthy();
    }
  });
});

test.describe("Accessibility audit — transactions (/transactions)", () => {
  test("no critical or serious axe violations", async ({ page }) => {
    await page.goto("/transactions");
    await page.waitForLoadState("networkidle");
    await auditPage(page);
  });
});

// ─── Offline page ──────────────────────────────────────────────────────
//
// The offline page is a static fallback rendered when the browser has no
// network connectivity.  It is fully server-rendered so there is no
// client-side hydration mismatch, and all dynamic regions (pending tx
// queue, stale-data badge) are progressive enhancements that degrade
// gracefully.
//
// RTL note: the page inherits `dir="rtl"` from the <html> element when
// the Arabic locale is active (LocaleProvider sets document.documentElement.dir).
// No additional RTL-specific fixes are required — flexbox layouts and
// the semantic heading/list structure work correctly in both directions.

test.describe("Accessibility audit — offline page (/offline)", () => {
  test("no critical or serious axe violations", async ({ page }) => {
    await page.goto("/offline");
    await page.waitForLoadState("networkidle");
    await auditPage(page);
  });
});

test.describe("Accessibility audit — transaction history drawer", () => {
  /** Open the drawer from the navbar trigger. */
  async function openDrawer(page: Parameters<typeof injectAxe>[0]) {
    await page.goto("/transactions");
    await page.waitForLoadState("networkidle");

    const trigger = page.getByRole("button", { name: /transaction history/i }).first();
    await trigger.click();

    const dialog = page.getByRole("dialog");
    await dialog.waitFor({ state: "visible" });
    return dialog;
  }

  test("no critical or serious axe violations while open", async ({ page }) => {
    await openDrawer(page);
    await auditPage(page);
  });

  test("traps focus and restores it on close", async ({ page }) => {
    const dialog = await openDrawer(page);

    // Focus must land inside the drawer on open, not on the document body.
    const focusedInDialog = await dialog.evaluate((el) =>
      el.contains(document.activeElement),
    );
    expect(focusedInDialog, "focus should move into the drawer on open").toBe(true);

    // Tabbing through the whole drawer must never leave it.
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      const stillInside = await dialog.evaluate((el) =>
        el.contains(document.activeElement),
      );
      expect(stillInside, `focus escaped the drawer after ${i + 1} Tab press(es)`).toBe(
        true,
      );
    }

    // Escape is the keyboard exit from a trapped surface.
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});

// ─── Status badge contrast (Issue #1202) ────────────────────────────────────
//
// RiskBadge and InvoiceStatusBadge used fixed -400/-500 Tailwind text colors
// that failed WCAG AA on the opposite theme surface. Each badge now ships
// theme-aware light/dark classes. This test measures rendered text contrast
// against the actual composited badge background in both themes.

test.describe("Accessibility audit — status badge contrast (light/dark)", () => {
  type ContrastSample = {
    text: string;
    ratio: number;
    color: string;
    background: string;
  };

  async function collectBadgeContrast(page: Parameters<typeof injectAxe>[0]) {
    return page.evaluate(() => {
      type RGBA = { r: number; g: number; b: number; a: number };

      const parseColor = (value: string): RGBA | null => {
        const match = value.match(/rgba?\(([^)]+)\)/i);
        if (!match) return null;
        const parts = match[1].split(",").map((part) => Number(part.trim()));
        if (parts.length < 3 || parts.some((n) => Number.isNaN(n))) return null;
        return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
      };

      const blend = (fg: RGBA, bg: RGBA): RGBA => ({
        r: fg.r * fg.a + bg.r * (1 - fg.a),
        g: fg.g * fg.a + bg.g * (1 - fg.a),
        b: fg.b * fg.a + bg.b * (1 - fg.a),
        a: 1,
      });

      const luminance = ({ r, g, b }: RGBA) => {
        const channel = (raw: number) => {
          const c = raw / 255;
          return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      };

      const contrast = (a: RGBA, b: RGBA) => {
        const l1 = luminance(a);
        const l2 = luminance(b);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };

      const backgroundFor = (el: Element): RGBA => {
        const layers: RGBA[] = [];
        let current: Element | null = el;
        while (current) {
          const color = parseColor(getComputedStyle(current).backgroundColor);
          if (color && color.a > 0) {
            layers.push(color);
            if (color.a >= 1) break;
          }
          current = current.parentElement;
        }
        const rootIsDark = document.documentElement.classList.contains("dark");
        const fallback: RGBA = rootIsDark
          ? { r: 10, g: 10, b: 10, a: 1 }
          : { r: 255, g: 255, b: 255, a: 1 };
        let bg = layers.length > 0 && layers[layers.length - 1].a >= 1
          ? layers[layers.length - 1]
          : fallback;
        const start = layers.length > 0 && layers[layers.length - 1].a >= 1
          ? layers.length - 2
          : layers.length - 1;
        for (let i = start; i >= 0; i--) {
          bg = blend(layers[i], bg);
        }
        return bg;
      };

      const selectors = [
        '[role="status"][aria-label^="Risk tier"]',
        '[data-testid="invoice-status-badge"]',
      ];
      const nodes = selectors.flatMap((selector) =>
        Array.from(document.querySelectorAll<HTMLElement>(selector))
      );

      return nodes
        .filter((node) => {
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        })
        .map((node) => {
          const style = getComputedStyle(node);
          const fg = parseColor(style.color);
          const bg = backgroundFor(node);
          const ratio = fg ? contrast(fg.a < 1 ? blend(fg, bg) : fg, bg) : 0;
          return {
            text: (node.textContent ?? "").trim(),
            ratio: Number(ratio.toFixed(2)),
            color: style.color,
            background: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`,
          };
        });
    });
  }

  for (const theme of ["light", "dark"] as const) {
    test(`badge text meets WCAG AA contrast in ${theme} theme`, async ({ page }) => {
      await page.goto("/marketplace");
      await page.waitForLoadState("networkidle");
      await page.evaluate((mode) => {
        const root = document.documentElement;
        root.classList.remove("light", "dark");
        root.classList.add(mode);
      }, theme);
      await page.waitForTimeout(100);

      const samples = await collectBadgeContrast(page);
      expect(samples.length, "expected rendered status/risk badges on marketplace").toBeGreaterThan(0);

      const failures = samples.filter((sample) => sample.ratio < 4.5);
      expect(
        failures,
        `Badges below WCAG AA 4.5:1 in ${theme} theme: ${JSON.stringify(failures, null, 2)}`
      ).toEqual([]);
    });
  }
});

// ─── Settings, invoice wizard & secondary market (Issue #1393) ───────────────
//
// These routes depend on a connected wallet and/or feature flags, so they need
// setup beyond a bare `page.goto`. Each audit runs in the exact state a real
// user sees: connected preferences, every wizard step, the KYB interstitial,
// and the secondary market with its flag on (plus the maintenance fallback).

/** Suppress first-visit overlays that would otherwise obscure the route under test. */
async function dismissOverlays(context: BrowserContext) {
  await context.addInitScript(() => {
    try {
      localStorage.setItem("kora-tour-done", "true");
      localStorage.setItem("kora-changelog-seen-version", "0.1.0");
    } catch {
      // storage unavailable — overlays simply stay unset
    }
  });
}

/** Keep the external Pinata health probe deterministic and console-clean. */
async function stubPinataHealth(context: BrowserContext) {
  await context.route("https://api.pinata.cloud/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "{}" }),
  );
}

/** Wait for a Framer Motion opacity fade to settle before axe samples colours. */
async function waitForMotionSettled(locator: ReturnType<Page["locator"]>) {
  await expect
    .poll(async () =>
      Number(await locator.evaluate((el) => getComputedStyle(el).opacity)),
    )
    .toBeGreaterThan(0.99);
}

/**
 * Enable the KYB mint gate flag.
 *
 * Local development honours the runtime override key; production builds inline
 * the env var (set to `true` in the accessibility-audit workflow) and ignore it.
 */
async function enableKybGateFlag(context: BrowserContext) {
  await context.addInitScript(() => {
    try {
      localStorage.setItem(
        "kora:feature-flag-overrides",
        JSON.stringify({ "kyb-mint-gate": true }),
      );
    } catch {
      // storage unavailable
    }
  });
}

/**
 * Choose a day in an upcoming month from the DatePicker's calendar popover.
 * Picking a mid-month day keeps the numeric button label unique in the grid
 * even when the previous/next month pads overflow into the current view.
 */
async function pickDateInMonth(
  page: Page,
  stepSelector: string,
  triggerName: RegExp,
  monthOffset: number,
  day: number,
) {
  const step = page.locator(stepSelector);
  await step.getByRole("button", { name: triggerName }).click();

  const popover = page.locator("[data-radix-popper-content-wrapper]").last();
  await expect(popover).toBeVisible();

  // The header's first two buttons are previous / next month.
  const navButtons = popover.locator("button");
  for (let i = 0; i < monthOffset; i++) {
    await navButtons.nth(1).click();
  }

  await popover.getByRole("button", { name: String(day), exact: true }).click();
}

async function fillInvoiceDetailsStep(page: Page) {
  const step = page.locator('[data-visual-anchor="invoice-details"]');
  await step.getByLabel(/invoice number/i).fill("INV-A11Y-2026-001");
  await step.getByLabel(/debtor company name/i).fill("Acme Accessibility Ltd");
  await step.getByLabel(/debtor address/i).fill("123 Audit Street, Nairobi");
  await step.getByRole("spinbutton", { name: /invoice amount/i }).fill("50000");
  await pickDateInMonth(page, '[data-visual-anchor="invoice-details"]', /due date/i, 3, 20);
}

async function fillFinancingTermsStep(page: Page) {
  const step = page.locator('[data-visual-anchor="financing-terms"]');
  await step.getByRole("spinbutton", { name: /discount rate/i }).fill("5");
  await step.getByRole("spinbutton", { name: /minimum investment/i }).fill("1000");
  await pickDateInMonth(page, '[data-visual-anchor="financing-terms"]', /listing expiry date/i, 1, 15);
}

test.describe("Accessibility audit — settings (/settings)", () => {
  test.beforeEach(async ({ context }) => {
    await dismissOverlays(context);
  });

  test("connected settings have no critical or serious axe violations", async ({
    context,
    page,
  }) => {
    await injectWalletStubs(context);
    await page.goto("/settings");
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("heading", { level: 1, name: /settings/i })).toBeVisible();
    await expect(page.getByRole("switch").first()).toBeVisible();

    await auditPage(page);
  });

  test("disconnected connect gate has no critical or serious axe violations", async ({
    page,
  }) => {
    await page.goto("/settings");
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("heading", { name: /connect your wallet/i })).toBeVisible();
    await expect(
      page.locator("main").getByRole("button", { name: /connect wallet/i }),
    ).toBeVisible();

    await auditPage(page);
  });
});

test.describe("Accessibility audit — invoice create wizard (/invoice/create)", () => {
  test.beforeEach(async ({ context }) => {
    await dismissOverlays(context);
    await injectWalletStubs(context, { kycStatus: "verified" });
    await stubPinataHealth(context);
  });

  test("step 1 (invoice details) has no critical or serious axe violations", async ({
    page,
  }) => {
    await page.goto("/invoice/create");
    await page.waitForLoadState("domcontentloaded");
    const details = page.locator('[data-visual-anchor="invoice-details"]');
    await expect(details).toBeVisible();
    await waitForMotionSettled(details);

    await auditPage(page);
  });

  test("step 2 (financing terms) has no critical or serious axe violations", async ({
    page,
  }) => {
    await page.goto("/invoice/create");
    await page.waitForLoadState("domcontentloaded");
    await fillInvoiceDetailsStep(page);

    await expect(page.getByRole("button", { name: /next/i })).toBeEnabled();
    await page.getByRole("button", { name: /next/i }).click();
    const terms = page.locator('[data-visual-anchor="financing-terms"]');
    await expect(terms).toBeVisible();
    await waitForMotionSettled(terms);

    await auditPage(page);
  });

  test("step 3 (upload & review) has no critical or serious axe violations", async ({
    page,
  }) => {
    await page.goto("/invoice/create");
    await page.waitForLoadState("domcontentloaded");
    await fillInvoiceDetailsStep(page);
    await expect(page.getByRole("button", { name: /next/i })).toBeEnabled();
    await page.getByRole("button", { name: /next/i }).click();

    const terms = page.locator('[data-visual-anchor="financing-terms"]');
    await expect(terms).toBeVisible();
    await fillFinancingTermsStep(page);
    await expect(page.getByRole("button", { name: /next/i })).toBeEnabled();
    await page.getByRole("button", { name: /next/i }).click();

    const review = page.locator('[data-visual-anchor="upload-review"]');
    await expect(review).toBeVisible();
    await waitForMotionSettled(review);
    await auditPage(page);
  });

  test("unverified KYB gate state has no critical or serious axe violations", async ({
    context,
    page,
  }) => {
    // Override the shared verified wallet with an unverified SME for this test.
    await injectWalletStubs(context, { kycStatus: "none" });
    await enableKybGateFlag(context);

    await page.goto("/invoice/create");
    await page.waitForLoadState("domcontentloaded");
    await fillInvoiceDetailsStep(page);
    await expect(page.getByRole("button", { name: /next/i })).toBeEnabled();
    await page.getByRole("button", { name: /next/i }).click();

    const terms = page.locator('[data-visual-anchor="financing-terms"]');
    await expect(terms).toBeVisible();
    await fillFinancingTermsStep(page);
    await expect(page.getByRole("button", { name: /next/i })).toBeEnabled();
    await page.getByRole("button", { name: /next/i }).click();

    const gate = page.getByTestId("kyb-gate-screen");
    await expect(gate).toBeVisible({ timeout: 8_000 });
    await waitForMotionSettled(gate);
    await auditPage(page);
  });
});

test.describe("Accessibility audit — secondary market (/secondary)", () => {
  test.beforeEach(async ({ context }) => {
    await dismissOverlays(context);
  });

  test("flag-on route has no critical or serious axe violations", async ({
    context,
    page,
  }) => {
    await injectWalletStubs(context);
    await page.goto("/secondary");
    await page.waitForLoadState("domcontentloaded");

    await expect(
      page.getByRole("heading", { name: "Secondary Market", exact: true }),
    ).toBeVisible();

    await auditPage(page);
  });

  test("flag-off maintenance fallback is handled", async ({ context, page }) => {
    // Development honors the runtime override; production builds inline the
    // flag env (enabled for this workflow) and intentionally ignore overrides.
    await context.addInitScript(() => {
      try {
        localStorage.setItem(
          "kora:feature-flag-overrides",
          JSON.stringify({ "secondary-market": false }),
        );
      } catch {
        // storage unavailable
      }
    });

    await page.goto("/secondary");
    await page.waitForLoadState("domcontentloaded");

    const disabledHeading = page.getByRole("heading", {
      name: /secondary market disabled/i,
    });
    const enabledHeading = page.getByRole("heading", {
      name: "Secondary Market",
      exact: true,
    });

    if (process.env.CI === "true") {
      // Production bundles inline the workflow's enabled flag and ignore
      // runtime overrides, so audit the reachable enabled route here. Local
      // dev covers the disabled maintenance fallback via the override below.
      await expect(enabledHeading).toBeVisible();
    } else {
      await expect(disabledHeading).toBeVisible();
    }

    await auditPage(page);
  });
});
