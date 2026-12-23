import React from "react";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RepaymentTimeline, type RepaymentTimelineProps } from "../RepaymentTimeline";
import enMessages from "@/messages/en.json";
import esMessages from "@/messages/es.json";
import arMessages from "@/messages/ar.json";
import ptBRMessages from "@/messages/pt-BR.json";

const FUNDED_AT = "2026-06-01T00:00:00.000Z";
const MATURITY_AT = "2026-07-01T00:00:00.000Z";

function renderTimeline(
  props: Partial<RepaymentTimelineProps> = {},
  locale = "en",
  messages: typeof enMessages = enMessages,
) {
  return render(
    <NextIntlClientProvider locale={locale} timeZone="UTC" messages={messages}>
      <RepaymentTimeline
        fundedAt={FUNDED_AT}
        maturityDate={MATURITY_AT}
        {...props}
      />
    </NextIntlClientProvider>,
  );
}

const progressbar = () => screen.getByRole("progressbar");
const progressFill = () => progressbar().firstElementChild as HTMLElement;

describe("RepaymentTimeline", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-16T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the funded state at lifecycle start", () => {
    vi.setSystemTime(new Date(FUNDED_AT));
    renderTimeline();

    expect(screen.getByRole("group", { name: "Repayment timeline" })).toBeInTheDocument();
    expect(screen.getByText("Funded")).toBeInTheDocument();
    expect(screen.getByText("Maturity")).toBeInTheDocument();
    expect(screen.getByText("Repaid")).toBeInTheDocument();
    expect(progressbar()).toHaveAttribute("aria-label", "Repayment progress");
    expect(progressbar()).toHaveAttribute("aria-valuemin", "0");
    expect(progressbar()).toHaveAttribute("aria-valuemax", "100");
    expect(progressbar()).toHaveAttribute("aria-valuenow", "0");
    expect(progressFill()).toHaveStyle({ width: "0%" });
    expect(screen.getByText("30 days left")).toBeInTheDocument();
    expect(screen.getByText("Active — in progress")).toBeInTheDocument();
    expect(screen.getByText("0% of lifecycle elapsed")).toBeInTheDocument();
    expect(screen.queryByText("Today")).not.toBeInTheDocument();
  });

  it("renders the in-progress percentage, days left, and today marker", () => {
    renderTimeline();

    expect(progressbar()).toHaveAttribute("aria-valuenow", "50");
    expect(progressFill()).toHaveStyle({ width: "50%" });
    expect(screen.getByText("15 days left")).toBeInTheDocument();
    expect(screen.getByText("Active — in progress")).toBeInTheDocument();
    expect(screen.getByText("50% of lifecycle elapsed")).toBeInTheDocument();
    expect(screen.getByText("Today")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Today: /)).toBeInTheDocument();
  });

  it("uses singular day copy when one day remains", () => {
    vi.setSystemTime(new Date("2026-06-30T00:00:00.000Z"));
    renderTimeline();

    expect(screen.getByText("1 day left")).toBeInTheDocument();
  });

  it("renders the overdue state with clamped progress", () => {
    vi.setSystemTime(new Date("2026-07-15T00:00:00.000Z"));
    renderTimeline();

    expect(progressbar()).toHaveAttribute("aria-valuenow", "100");
    expect(progressFill()).toHaveStyle({ width: "100%" });
    expect(screen.getByText("Awaiting repayment")).toBeInTheDocument();
    expect(screen.getByText("100% of lifecycle elapsed")).toBeInTheDocument();
    expect(screen.queryByText(/day left|days left/)).not.toBeInTheDocument();
    expect(screen.queryByText("Today")).not.toBeInTheDocument();
  });

  it("renders the repaid state with repaid date and yield", () => {
    vi.setSystemTime(new Date("2026-07-15T00:00:00.000Z"));
    renderTimeline({
      isRepaid: true,
      repaidAt: "2026-07-05T00:00:00.000Z",
      yieldReceived: "125.00 USDC",
    });

    expect(progressbar()).toHaveAttribute("aria-valuenow", "100");
    expect(progressFill()).toHaveStyle({ width: "100%" });
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.getByText("+125.00 USDC")).toBeInTheDocument();
    expect(screen.getByText("Jul 5, 2026")).toBeInTheDocument();
    expect(screen.queryByText(/of lifecycle elapsed/)).not.toBeInTheDocument();
    expect(screen.queryByText("Today")).not.toBeInTheDocument();
  });

  it("falls back to the maturity date when repaidAt is omitted", () => {
    vi.setSystemTime(new Date("2026-07-15T00:00:00.000Z"));
    renderTimeline({ isRepaid: true });

    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.getAllByText("Jul 1, 2026")).toHaveLength(2);
  });

  it.each([
    ["invalid funded and maturity dates", "not-a-date", "also-not-a-date"],
    ["valid funded date and invalid maturity date", FUNDED_AT, "not-a-date"],
    ["invalid funded date and valid maturity date", "not-a-date", MATURITY_AT],
  ])("renders safely with %s", (_label, fundedAt, maturityDate) => {
    renderTimeline({ fundedAt, maturityDate });

    expect(progressbar()).toHaveAttribute("aria-valuenow", "0");
    expect(progressFill()).toHaveStyle({ width: "0%" });
    expect(screen.getByText("0% of lifecycle elapsed")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/NaN/);
  });

  it("clamps progress at 0 before funding and 100 when the window is inverted", () => {
    vi.setSystemTime(new Date("2026-05-15T00:00:00.000Z"));
    const { unmount } = renderTimeline();
    expect(progressbar()).toHaveAttribute("aria-valuenow", "0");
    expect(progressFill()).toHaveStyle({ width: "0%" });
    unmount();

    vi.setSystemTime(new Date("2026-06-15T00:00:00.000Z"));
    renderTimeline({ fundedAt: "2026-07-01T00:00:00.000Z", maturityDate: "2026-06-01T00:00:00.000Z" });
    expect(progressbar()).toHaveAttribute("aria-valuenow", "100");
    expect(progressFill()).toHaveStyle({ width: "100%" });
  });

  it.each([
    ["es", esMessages],
    ["ar", arMessages],
    ["pt-BR", ptBRMessages],
  ])("renders localized milestones and status for %s", (locale, messages) => {
    renderTimeline({}, locale, messages as typeof enMessages);

    expect(
      screen.getByRole("group", { name: messages.repaymentTimeline.ariaLabel }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(messages.repaymentTimeline.milestones.funded),
    ).toBeInTheDocument();
    expect(
      screen.getByText(messages.repaymentTimeline.milestones.maturity),
    ).toBeInTheDocument();
    expect(
      screen.getByText(messages.repaymentTimeline.milestones.repaid),
    ).toBeInTheDocument();
    expect(
      screen.getByText(messages.repaymentTimeline.status.inProgress),
    ).toBeInTheDocument();
    expect(
      screen.getByText(messages.repaymentTimeline.today),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        messages.repaymentTimeline.lifecycleElapsed.replace("{percent}", "50"),
      ),
    ).toBeInTheDocument();
    expect(progressbar()).toHaveAttribute(
      "aria-label",
      messages.repaymentTimeline.progressLabel,
    );
  });
});
