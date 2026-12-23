import { test, expect } from "@playwright/test";

test.describe("Feedback widget (#1364)", () => {
  test("submits feedback and shows rate-limit retry message", async ({ page }) => {
    let requestCount = 0;
    let csrfHeader = "";

    await page.route("**/api/feedback", async (route) => {
      requestCount += 1;
      csrfHeader = route.request().headers()["x-kora-csrf"] ?? "";

      if (requestCount === 1) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true, issueUrl: "https://github.com/example/repo/issues/1" }),
        });
        return;
      }

      await route.fulfill({
        status: 429,
        contentType: "application/json",
        headers: { "Retry-After": "60" },
        body: JSON.stringify({
          error: "Too many feedback submissions. Please try again later.",
          retryAfterSeconds: 60,
        }),
      });
    });

    await page.goto("/");

    // Open widget
    await page.getByRole("button", { name: "Open feedback form" }).click();
    const dialog = page.getByRole("dialog", { name: "Feedback form" });
    await expect(dialog).toBeVisible();

    // Fill and submit (success path)
    await dialog.getByLabel("Title").fill("Checkout flow broke");
    await dialog.getByLabel("Description").fill("The fund button fails after wallet connect on testnet.");
    await dialog.getByRole("button", { name: "Submit" }).click();

    await expect(page.getByText("Feedback submitted — thanks for helping improve Kora!")).toBeVisible();
    expect(requestCount).toBe(1);
    expect(csrfHeader).toBeTruthy();

    // Reopen and force 429
    await page.getByRole("button", { name: "Open feedback form" }).click();
    const dialog2 = page.getByRole("dialog", { name: "Feedback form" });
    await expect(dialog2).toBeVisible();
    await dialog2.getByLabel("Title").fill("Still broken");
    await dialog2.getByLabel("Description").fill("Second attempt should be rate limited by the server.");
    await dialog2.getByRole("button", { name: "Submit" }).click();

    // Rate-limit path: inline alert rendered and submit disabled.
    await expect(dialog2.getByRole("alert")).toBeVisible();
    await expect(dialog2.getByRole("button", { name: /Retry in|Submit/i })).toBeDisabled();
    expect(requestCount).toBe(2);
  });
});
