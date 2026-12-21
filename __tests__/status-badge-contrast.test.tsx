import React from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";

import { RiskBadge, Badge, type AnyRiskTier } from "@/components/ui/badge";
import { InvoiceStatusBadge } from "@/components/invoice/InvoiceStatusBadge";
import type { InvoiceStatus } from "@/types";

const TIERS: AnyRiskTier[] = ["AAA", "AA", "A", "BBB", "BB", "B", "C", "D", "CCC"];
const STATUSES: InvoiceStatus[] = [
  "draft",
  "pending_mint",
  "listed",
  "partially_funded",
  "active",
  "fully_funded",
  "repaid",
  "defaulted",
  "cancelled",
];

const STATUS_KEYS = [
  "draft",
  "pendingMint",
  "listed",
  "partiallyFunded",
  "active",
  "fullyFunded",
  "repaid",
  "defaulted",
  "cancelled",
  "expired",
];

const invoiceStatusMessages = {
  invoiceStatus: {
    ...Object.fromEntries(
      STATUS_KEYS.map((key) => [key, { label: key, description: `${key} desc`, action: "next" }])
    ),
    nextLabel: "Next: {action}",
  },
};

function expectThemeAwareClasses(element: HTMLElement, scope: string) {
  const className = element.getAttribute("class") ?? "";
  expect(className, `${scope} must define light-mode text color`).toMatch(
    /(?:^|\s)text-(?:zinc|teal|blue|green|red|amber|yellow|orange|emerald)-\d{3}(?:\s|$)/
  );
  expect(className, `${scope} must define a dark-mode text color`).toMatch(
    /(?:^|\s)dark:text-(?:zinc|teal|blue|green|red|amber|yellow|orange|emerald)-\d{3}(?:\s|$)/
  );
  expect(className, `${scope} must not use a lone -400/-500 text color`).not.toMatch(
    /(?:^|\s)(?<!dark:)text-(?:zinc|teal|blue|green|red|amber|yellow|orange|emerald)-(?:300|400|500)(?:\s|$)/
  );
}

describe("status badge contrast theming (Issue #1202)", () => {
  it("RiskBadge exposes light and dark text classes for every tier", () => {
    const { container } = render(
      <div>
        {TIERS.map((tier) => (
          <RiskBadge key={tier} tier={tier} tooltip={false} />
        ))}
      </div>
    );

    TIERS.forEach((tier) => {
      const el = container.querySelector<HTMLElement>(`[aria-label^="Risk tier ${tier}:"]`);
      expect(el, `RiskBadge tier ${tier} rendered`).not.toBeNull();
      expectThemeAwareClasses(el!, `RiskBadge ${tier}`);
    });
  });

  it("InvoiceStatusBadge exposes light and dark text classes for every status", () => {
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={invoiceStatusMessages}>
        <div>
          {STATUSES.map((status) => (
            <InvoiceStatusBadge key={status} status={status} />
          ))}
        </div>
      </NextIntlClientProvider>
    );

    const badges = container.querySelectorAll<HTMLElement>('[data-testid="invoice-status-badge"]');
    expect(badges).toHaveLength(STATUSES.length);
    badges.forEach((badge, index) => {
      expectThemeAwareClasses(badge, `InvoiceStatusBadge ${STATUSES[index]}`);
    });
    expect(screen.getAllByTestId("invoice-status-badge")).toHaveLength(STATUSES.length);
  });

  it.each([
    ["success", "success"],
    ["warning", "warning"],
    ["danger", "danger"],
    ["info", "info"],
  ] as const)("Badge variant %s is theme-aware", (variant, label) => {
    const { getByText } = render(<Badge variant={variant}>{label}</Badge>);
    expectThemeAwareClasses(getByText(label), `Badge ${variant}`);
  });
});
