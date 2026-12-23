import { test, expect } from "@playwright/test";

import { installMockWallet, connectMockWallet, MOCK_ADDRESS } from "./helpers/mock-wallet";

test.describe("settings page", () => {
  test.beforeEach(async ({ page }) => {
    await installMockWallet(page);
  });

  test("shows the wallet-required empty state while disconnected", async ({ page }) => {
    await page.goto("/settings");

    // Preferences are per-wallet, so the disconnected surface is a connect gate
    // rather than the notification toggles.
    await expect(page.getByRole("button", { name: /connect/i })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("connect CTA opens the wallet modal", async ({ page }) => {
    await page.goto("/settings");

    await page.getByRole("button", { name: /connect/i }).click();

    // The CTA routes through the shared wallet modal, not a bespoke flow.
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  test("renders notification settings once connected", async ({ page }) => {
    await connectMockWallet(page);
    await page.goto("/settings");

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("switch").first()).toBeVisible();
  });

  test("persists notification preferences across a reload", async ({ page }) => {
    await connectMockWallet(page);
    await page.goto("/settings");

    const toggle = page.getByRole("switch").first();
    await expect(toggle).toBeVisible();

    const initial = await toggle.getAttribute("aria-checked");
    await toggle.click();
    const toggled = await toggle.getAttribute("aria-checked");
    expect(toggled).not.toBe(initial);

    await page.reload();

    // settingsStore persists per wallet, so the flipped value must survive.
    await expect(page.getByRole("switch").first()).toHaveAttribute(
      "aria-checked",
      toggled as string,
    );
  });

  test("scopes persistence to the connected wallet's bucket", async ({ page }) => {
    await connectMockWallet(page);
    await page.goto("/settings");

    const toggle = page.getByRole("switch").first();
    await expect(toggle).toBeVisible();
    await toggle.click();

    // The persist key rotates to kora-settings-store-${address} on connect, so
    // the wallet's profile lives in its own bucket...
    const bucket = await page.evaluate(
      (address) => localStorage.getItem(`kora-settings-store-${address}`),
      MOCK_ADDRESS,
    );
    expect(bucket).toBeTruthy();
    const walletState = JSON.parse(bucket as string).state;
    expect(walletState.notifications).toBeTruthy();

    // ...and the shared/disconnected bucket never persists the cross-wallet
    // snapshot map, so one profile's preferences cannot linger for the next.
    const shared = await page.evaluate(() =>
      localStorage.getItem("kora-settings-store"),
    );
    if (shared) {
      expect(JSON.parse(shared).state.notificationsByWallet).toBeUndefined();
    }
  });
});

test.describe("address book", () => {
  test("adds, rejects invalid/duplicate, enforces label length, persists across reload, and removes", async ({ page }) => {
    await installMockWallet(page);
    await connectMockWallet(page);
    await page.goto("/settings");

    await page.getByRole("button", { name: /address book/i }).click();
    const dialog = page.getByRole("dialog", { name: /address book/i });
    await expect(dialog).toBeVisible();

    const validAddress = "GDFEAXG4RRTEK4J6Q3MRCTKHWYLLVM4J37YG3LUDZL2MRUHIU3C3CD2U";

    // Reject invalid address.
    await dialog.locator("#ab-address").fill("not-a-stellar-address");
    await dialog.locator("#ab-address").blur();
    await expect(dialog.getByText(/invalid stellar address format/i)).toBeVisible();

    // Add valid address with a label (label length limit enforced).
    await dialog.locator("#ab-address").fill(validAddress);
    const longLabel = "L".repeat(80);
    await dialog.locator("#ab-label").fill(longLabel);
    await expect(dialog.locator("#ab-label")).toHaveValue("L".repeat(64));
    await dialog.getByRole("button", { name: /add to address book/i }).click();

    await expect(dialog.getByText("L".repeat(64))).toBeVisible();
    await expect(dialog.getByText(validAddress.slice(0, 4))).toBeVisible();

    // Duplicate address rejected (no second entry added).
    await dialog.locator("#ab-address").fill(validAddress);
    await dialog.locator("#ab-label").fill("Duplicate label");
    await dialog.getByRole("button", { name: /add to address book/i }).click();
    await expect(dialog.getByText("Duplicate label")).toHaveCount(0);
    await expect(dialog.getByText("L".repeat(64))).toHaveCount(1);

    // Persists across reload.
    await page.reload();
    await page.getByRole("button", { name: /address book/i }).click();
    const reopened = page.getByRole("dialog", { name: /address book/i });
    await expect(reopened).toBeVisible();
    await expect(reopened.getByText("L".repeat(64))).toBeVisible();

    // Remove entry.
    await reopened.getByRole("button", { name: /delete/i }).first().click();
    await reopened.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(reopened.getByText("L".repeat(64))).toHaveCount(0);
    await expect(reopened.getByText(/no saved addresses/i)).toBeVisible();
  });
});
