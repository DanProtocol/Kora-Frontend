/**
 * Locale switch state preservation — desktop and mobile viewports.
 *
 * Switching locale calls router.refresh(); marketplace filters live in the URL
 * and client store, and scroll position should survive the refresh. These tests
 * pin the user-facing flow at both viewport sizes.
 */

import { test, expect, type Page } from "@playwright/test";

const MARKETPLACE_URL =
  "/marketplace?categories=technology&riskTiers=A&sortBy=apr_desc";

const preservedSearch = "categories=technology&riskTiers=A&sortBy=apr_desc";

async function switchToSpanish(page: Page) {
  await page.locator('button[aria-haspopup="listbox"]').first().click();
  await page.getByRole("option", { name: "Español" }).click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.lang))
    .toBe("es");
}

async function resetLocale(page: Page) {
  await page.context().clearCookies();
  await page.goto(MARKETPLACE_URL);
  await page.waitForLoadState("networkidle");
}

test.describe("Locale switch preserves marketplace state — desktop", () => {
  test.beforeEach(async ({ page }) => {
    await resetLocale(page);
  });

  test("keeps filters in the URL and re-renders in the selected locale", async ({
    page,
  }) => {
    await page.evaluate(() => window.history.replaceState({}, "", "/marketplace?categories=technology&riskTiers=A&q=demo"));
    await switchToSpanish(page);

    await expect(page).toHaveURL(/categories=technology/);
    await expect(page).toHaveURL(/riskTiers=A/);
    await expect(page).toHaveURL(/q=demo/);
    const cookie = (await page.context().cookies()).find((c) => c.name === "kora-locale");
    expect(cookie?.value).toBe("es");
  });

  test("keeps scroll offset after switching locale", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    await page.evaluate(() => window.scrollTo(0, 420));
    await page.waitForTimeout(50);
    const before = await page.evaluate(() => window.scrollY);
    expect(before).toBeGreaterThan(0);

    await switchToSpanish(page);

    await expect
      .poll(() => page.evaluate((expected) => Math.abs(window.scrollY - expected), before))
      .toBeLessThanOrEqual(4);
  });
});

test.describe("Locale switch preserves marketplace state — mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test.beforeEach(async ({ page }) => {
    await resetLocale(page);
  });

  test("keeps filters in the URL on a mobile viewport", async ({ page }) => {
    await switchToSpanish(page);
    await expect(page).toHaveURL(new RegExp(preservedSearch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    const cookie = (await page.context().cookies()).find((c) => c.name === "kora-locale");
    expect(cookie?.value).toBe("es");
  });
});
