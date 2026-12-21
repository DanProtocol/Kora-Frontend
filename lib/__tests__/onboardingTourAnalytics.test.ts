import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  buildOnboardingTourPayload,
  getLocalOnboardingTourEvents,
  sanitizeTourPersona,
  sanitizeTourStepId,
  trackOnboardingTourCompleted,
  trackOnboardingTourSkipped,
  trackOnboardingTourStepViewed,
} from "@/lib/marketplaceAnalytics";

describe("onboarding tour analytics payloads", () => {
  it("allow-lists persona and step fields with no PII", () => {
    const payload = buildOnboardingTourPayload(
      {
        event: "onboarding_tour_step_viewed",
        persona: "investor",
        stepId: "findOpportunity",
        stepIndex: 0,
        totalSteps: 5,
      },
      123
    );

    expect(payload).toEqual({
      event: "onboarding_tour_step_viewed",
      persona: "investor",
      step_index: 0,
      step_id: "findOpportunity",
      total_steps: 5,
      timestamp: 123,
    });
    expect(Object.keys(payload).sort()).toEqual(
      ["event", "persona", "step_id", "step_index", "timestamp", "total_steps"].sort()
    );
  });

  it("falls back to unknown for unsafe persona/step values and clamps counters", () => {
    expect(sanitizeTourPersona("investor@example.com")).toBe("unknown");
    expect(sanitizeTourPersona("sme")).toBe("sme");
    expect(sanitizeTourStepId("GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ")).toBe(
      "unknown"
    );
    expect(sanitizeTourStepId("<script>")).toBe("unknown");

    const payload = buildOnboardingTourPayload({
      event: "onboarding_tour_completed",
      persona: null,
      stepId: "bad step id!",
      stepIndex: -4.5,
      totalSteps: 99999,
    });
    expect(payload.persona).toBe("unknown");
    expect(payload.step_id).toBe("unknown");
    expect(payload.step_index).toBe(0);
    expect(payload.total_steps).toBe(1000);
  });
});

describe("onboarding tour event dispatch", () => {
  beforeEach(() => {
    localStorage.clear();
    delete (window as unknown as { gtag?: unknown }).gtag;
    delete (window as unknown as { plausible?: unknown }).plausible;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("buffers step/completed/skipped events locally and forwards to gtag/plausible", () => {
    const gtag = vi.fn();
    const plausible = vi.fn();
    Object.assign(window, { gtag, plausible });

    trackOnboardingTourStepViewed({
      persona: "sme",
      stepId: "mintInvoice",
      stepIndex: 0,
      totalSteps: 3,
    });
    trackOnboardingTourSkipped({
      persona: "sme",
      stepId: "mintInvoice",
      stepIndex: 0,
      totalSteps: 3,
    });
    trackOnboardingTourCompleted({
      persona: "sme",
      stepId: "marketplaceVisibility",
      stepIndex: 2,
      totalSteps: 3,
    });

    const events = getLocalOnboardingTourEvents();
    expect(events.map((event) => event.event)).toEqual([
      "onboarding_tour_step_viewed",
      "onboarding_tour_skipped",
      "onboarding_tour_completed",
    ]);
    expect(gtag).toHaveBeenCalledTimes(3);
    expect(plausible).toHaveBeenCalledTimes(3);
    expect(gtag).toHaveBeenCalledWith("event", "onboarding_tour_step_viewed", {
      persona: "sme",
      step_index: 0,
      step_id: "mintInvoice",
      total_steps: 3,
    });
  });

  it("does not record events after analytics opt-out", () => {
    localStorage.setItem("kora-analytics-opt-out", "true");
    trackOnboardingTourCompleted({
      persona: "investor",
      stepId: "trackPortfolio",
      stepIndex: 3,
      totalSteps: 5,
    });
    expect(getLocalOnboardingTourEvents()).toHaveLength(0);
  });
});
