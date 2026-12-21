"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import { ChevronRight, X } from "lucide-react";
import { useTranslations } from "next-intl";
import TourTooltip from "./TourTooltip";
import { useSettingsStore, type Persona } from "@/store/settingsStore";
import { useFeatureFlag } from "@/lib/featureFlags";
import {
  trackOnboardingTourCompleted,
  trackOnboardingTourSkipped,
  trackOnboardingTourStepViewed,
} from "@/lib/marketplaceAnalytics";

export const TOUR_STORAGE_KEY = "kora-tour-done";

interface TourStep {
  titleKey: string;
  bodyKey: string;
  selector: string;
  placement: "top" | "bottom" | "left" | "right";
  /**
   * Skip the step silently when its DOM target is absent. Both step lists
   * share this shape: the SME list has no optional steps, which is exactly why
   * reading `current.optional` off the union used to be a type error.
   */
  optional?: boolean;
}

const INVESTOR_STEPS: TourStep[] = [
  { titleKey: "findOpportunityTitle",  bodyKey: "findOpportunityBody",  selector: "[data-tour='marketplace-search']", placement: "bottom" as const },
  { titleKey: "reviewDetailsTitle",    bodyKey: "reviewDetailsBody",    selector: "[data-tour='invoice-card']",        placement: "right" as const },
  { titleKey: "fundInvoiceTitle",      bodyKey: "fundInvoiceBody",      selector: "[data-tour='fund-button']",         placement: "top" as const },
  { titleKey: "trackPortfolioTitle",   bodyKey: "trackPortfolioBody",   selector: "[data-tour='investor-dashboard']",  placement: "bottom" as const },
  { titleKey: "viewAnalyticsTitle",    bodyKey: "viewAnalyticsBody",    selector: "[data-tour='analytics-header']",   placement: "bottom" as const, optional: true },
];

const SME_STEPS: TourStep[] = [
  { titleKey: "mintInvoiceTitle",            bodyKey: "mintInvoiceBody",            selector: "[data-tour='create-invoice-btn']", placement: "bottom" as const },
  { titleKey: "smeDashboardTitle",           bodyKey: "smeDashboardBody",           selector: "[data-tour='dashboard-link']",     placement: "bottom" as const },
  { titleKey: "marketplaceVisibilityTitle",  bodyKey: "marketplaceVisibilityBody",  selector: "[data-tour='marketplace-link']",    placement: "bottom" as const },
];

const ELIGIBLE_ROUTES = ["/marketplace", "/dashboard/sme", "/dashboard/investor", "/invoice/create", "/analytics"];

function stepAnalyticsId(step: TourStep): string {
  return step.titleKey.replace(/Title$/, "");
}

export default function OnboardingTour() {
  const t = useTranslations("onboarding");
  const pathname = usePathname();
  const enabled = useFeatureFlag("onboarding-tour");
  const { tour, setTourSettings } = useSettingsStore();

  const [open, setOpen] = useState(false);
  const lastTrackedStepRef = useRef<string | null>(null);
  // Motion preference (#1125): the progress bar is the only animation here, and
  // it must not move for users who asked their OS to reduce motion.
  const prefersReducedMotion = useReducedMotion();

  const persona = tour.persona;
  const steps = persona === "sme" ? SME_STEPS : INVESTOR_STEPS;
  const stepIndex = Math.min(tour.stepIndex ?? 0, steps.length - 1);

  const finishTour = (outcome: "completed" | "skipped") => {
    const current = steps[stepIndex] ?? steps[0];
    const context = {
      persona,
      stepId: current ? stepAnalyticsId(current) : "unknown",
      stepIndex: Math.max(0, stepIndex),
      totalSteps: steps.length,
    };
    if (outcome === "completed") {
      trackOnboardingTourCompleted(context);
    } else {
      trackOnboardingTourSkipped(context);
    }
    try {
      localStorage.setItem(TOUR_STORAGE_KEY, "true");
    } catch {
      // storage unavailable
    }
    setTourSettings({ completed: true, skipped: outcome === "skipped" });
    setOpen(false);
  };

  // Gracefully skip a step when its DOM target is absent, but only for steps
  // flagged as `optional` (e.g. the analytics page may not be reachable for
  // all users). Required steps are always shown regardless of DOM presence.
  useEffect(() => {
    if (!open) return;
    const current = steps[stepIndex];
    if (!current.optional) return;
    if (!document.querySelector(current.selector)) {
      const nextIndex = stepIndex + 1;
      if (nextIndex < steps.length) {
        setTourSettings({ stepIndex: nextIndex });
      } else {
        // No more steps — finish the tour inline.
        finishTour("skipped");
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, stepIndex, steps]);

  // Check route eligibility and completion status
  useEffect(() => {
    if (!enabled) {
      setOpen(false);
      return;
    }

    // Do not run on deep detail links like /marketplace/inv_001
    if (!ELIGIBLE_ROUTES.includes(pathname)) {
      setOpen(false);
      return;
    }

    let isDone = tour.completed || tour.skipped;
    try {
      if (localStorage.getItem(TOUR_STORAGE_KEY) === "true") {
        isDone = true;
      }
    } catch {
      // storage unavailable
    }

    if (!isDone) {
      const timer = window.setTimeout(() => setOpen(true), 400);
      return () => window.clearTimeout(timer);
    } else {
      setOpen(false);
    }
  }, [pathname, enabled, tour.completed, tour.skipped]);

  // Emit one step-viewed funnel event per persona/step visit. Never includes
  // PII — only the allow-listed persona, static step id, and counters (#1195).
  useEffect(() => {
    if (!open || !enabled) {
      lastTrackedStepRef.current = null;
      return;
    }
    const current = steps[stepIndex];
    if (!current) return;
    const stepId = stepAnalyticsId(current);
    const key = `${persona}:${stepIndex}:${stepId}`;
    if (lastTrackedStepRef.current === key) return;
    lastTrackedStepRef.current = key;
    trackOnboardingTourStepViewed({
      persona,
      stepId,
      stepIndex,
      totalSteps: steps.length,
    });
  }, [open, enabled, persona, stepIndex, steps]);

  const handleComplete = () => finishTour("completed");

  const handleSkip = () => finishTour("skipped");

  const handleStepChange = (newIndex: number) => {
    setTourSettings({ stepIndex: newIndex });
  };

  const handlePersonaSelect = (newPersona: Persona) => {
    if (newPersona !== persona) {
      setTourSettings({ persona: newPersona, stepIndex: 0 });
    }
  };

  if (!enabled || !open || !ELIGIBLE_ROUTES.includes(pathname)) return null;

  const current = steps[stepIndex];

  return (
    <TourTooltip
      targetSelector={current.selector}
      open
      placement={current.placement}
      onClose={handleSkip}
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-primary">
            {t("step", { current: stepIndex + 1, total: steps.length })}
          </span>
          {/* Persona selector tabs */}
          <div className="inline-flex rounded-md bg-muted/60 p-0.5" role="group" aria-label={t("selectPersona")}>
            <button
              type="button"
              onClick={() => handlePersonaSelect("investor")}
              className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                persona === "investor"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t("personaInvestor")}
            </button>
            <button
              type="button"
              onClick={() => handlePersonaSelect("sme")}
              className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                persona === "sme"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t("personaSme")}
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={handleSkip}
          className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label={t("skipLabel")}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mb-3 h-1 overflow-hidden rounded-full bg-muted">
        <motion.div
          className="h-full bg-primary"
          initial={false}
          animate={{ width: `${((stepIndex + 1) / steps.length) * 100}%` }}
          transition={prefersReducedMotion ? { duration: 0 } : undefined}
        />
      </div>

      <h2 className="mb-1 font-semibold text-foreground">
        {t(`steps.${current.titleKey}`)}
      </h2>
      <p className="mb-4 text-xs leading-relaxed text-muted-foreground">
        {t(`steps.${current.bodyKey}`)}
      </p>

      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={handleSkip}
          className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          {t("skipTour")}
        </button>
        <div className="flex items-center gap-2">
          {stepIndex > 0 && (
            <button
              type="button"
              onClick={() => handleStepChange(stepIndex - 1)}
              className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
            >
              {t("back")}
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              stepIndex === steps.length - 1 ? handleComplete() : handleStepChange(stepIndex + 1)
            }
            className="flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
          >
            {stepIndex === steps.length - 1 ? t("finish") : t("next")}
            {stepIndex < steps.length - 1 && <ChevronRight className="h-3 w-3" />}
          </button>
        </div>
      </div>
    </TourTooltip>
  );
}

