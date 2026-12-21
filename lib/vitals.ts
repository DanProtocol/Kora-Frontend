/**
 * Web Vitals reporting with configurable sample rate.
 *
 * ## Configuration
 * Set `NEXT_PUBLIC_VITALS_SAMPLE_RATE` in your `.env` to a value between
 * `0` (never report) and `1` (always report, default). For example:
 *
 *   NEXT_PUBLIC_VITALS_SAMPLE_RATE=0.1   # report 10 % of sessions
 *
 * ## Privacy Impact
 * Web Vitals measurements contain no PII, but each report includes the
 * current page URL and a session-scoped random ID. At sample rates above
 * ~5 % the volume of data sent to your analytics endpoint may be
 * significant; keep the rate low in production unless you explicitly need
 * full coverage. Set the rate to `0` to disable reporting entirely and
 * send no data to the endpoint.
 */

import type { Metric } from "web-vitals";

/** Fraction of page-loads that report vitals. Range: [0, 1]. Default: 1. */
const SAMPLE_RATE = Math.min(
  1,
  Math.max(
    0,
    parseFloat(process.env.NEXT_PUBLIC_VITALS_SAMPLE_RATE ?? "1")
  )
);

/** True for this page load — decided once so rate stays stable per session. */
const SHOULD_REPORT = Math.random() < SAMPLE_RATE;

type ReportHandler = (metric: Metric) => void;

/**
 * Report a single metric to your analytics endpoint (or console in dev).
 * Swap the body of `send` for your real analytics sink.
 */
function send(metric: Metric): void {
  if (process.env.NODE_ENV === "development") {
    // eslint-disable-next-line no-console
    console.debug(`[vitals] ${metric.name} = ${Math.round(metric.value)}`, metric);
    return;
  }

  const endpoint = process.env.NEXT_PUBLIC_VITALS_ENDPOINT;
  if (!endpoint) return;

  const body = JSON.stringify({
    name: metric.name,
    value: metric.value,
    rating: metric.rating,
    delta: metric.delta,
    id: metric.id,
    navigationType: metric.navigationType,
    url: window.location.href,
  });

  // Use `navigator.sendBeacon` when available so the report survives page unload.
  if (navigator.sendBeacon) {
    navigator.sendBeacon(endpoint, body);
  } else {
    fetch(endpoint, { method: "POST", body, keepalive: true }).catch(() => {});
  }
}

/**
 * Wire up all Core Web Vitals. Call once from your root layout / `_app`.
 *
 * @example
 * // app/layout.tsx — Next.js App Router
 * import { reportWebVitals } from "@/lib/vitals";
 * export function reportWebVitals(metric: Metric) {
 *   // routed here by Next.js; then forwarded with sample-rate gate.
 * }
 *
 * // Or use the hook-style initialiser below directly in a client component.
 */
export function initVitals(): void {
  if (!SHOULD_REPORT) return;

  // Lazily import web-vitals so the bundle is not bloated for the ~100 %
  // of sessions that never reach this code when SAMPLE_RATE is very low.
  import("web-vitals").then(({ onCLS, onFCP, onINP, onLCP, onTTFB }) => {
    const handler: ReportHandler = (m) => send(m);
    onCLS(handler);
    onFCP(handler);
    onINP(handler);
    onLCP(handler);
    onTTFB(handler);
  });
}

/**
 * Next.js built-in `reportWebVitals` export hook.
 * Re-export from `app/layout.tsx` or `pages/_app.tsx` to plug in automatically.
 */
export function reportWebVitals(metric: Metric): void {
  if (SHOULD_REPORT) send(metric);
}

export { SAMPLE_RATE };
