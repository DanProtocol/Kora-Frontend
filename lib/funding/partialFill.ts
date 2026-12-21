/**
 * Partial-fill funding math and validation.
 *
 * Pure helpers shared by the marketplace funding panel so that remaining
 * capacity, min/max ticket clamps and balance checks are computed in one
 * place instead of being re-derived inline in the UI.
 *
 * Validation returns i18n message keys (plus interpolation values) rather
 * than formatted strings — formatting stays the caller's job.
 */

/** Tolerance for float comparisons on 2-decimal money amounts. */
const EPSILON = 1e-9;

export type FundingRejectionReason =
  | "invalid"
  | "notPositive"
  | "belowMinTicket"
  | "aboveMaxTicket"
  | "exceedsCapacity"
  | "insufficientBalance"
  | "dustRemainder";

export interface FundingLimits {
  /** Capacity still open on the invoice, in the invoice currency. */
  remainingCapacity: number;
  /** Smallest ticket an investor may take. */
  minTicket: number;
  /** Largest single ticket, when the listing caps it. */
  maxTicket?: number | null;
  /** Investor's spendable USDC balance; `null`/`undefined` when unknown. */
  availableBalance?: number | null;
}

export interface FundingEvaluation {
  ok: boolean;
  reason?: FundingRejectionReason;
  /** Key under the `invoiceDetail.errors` namespace. */
  messageKey?: string;
  /** Interpolation values for `messageKey`. */
  values?: Record<string, number>;
  /** Parsed amount when the input was numeric. */
  amount?: number;
}

/** Remaining capacity of a listing, never negative. */
export function computeRemainingCapacity(financingAmount: number, totalRaised: number): number {
  if (!Number.isFinite(financingAmount) || !Number.isFinite(totalRaised)) return 0;
  return Math.max(0, financingAmount - totalRaised);
}

/**
 * Largest amount an investor can currently fund: the remaining capacity,
 * bounded by the max ticket and their balance.
 */
export function maxFundableAmount(limits: FundingLimits): number {
  const caps = [limits.remainingCapacity];
  if (typeof limits.maxTicket === "number" && limits.maxTicket > 0) {
    caps.push(limits.maxTicket);
  }
  if (typeof limits.availableBalance === "number") {
    caps.push(limits.availableBalance);
  }
  return Math.max(0, Math.min(...caps));
}

/** Clamp a requested amount into the fundable band. */
/** Precision used by on-chain Soroban token amounts (7 decimal places). */
export const FUNDING_AMOUNT_DECIMALS = 7;
const FUNDING_AMOUNT_SCALE = 10 ** FUNDING_AMOUNT_DECIMALS;

export interface FundingSliderConstraints {
  min: number;
  max: number;
  step: number;
}

function toBaseUnits(amount: number): number {
  return Math.round(amount * FUNDING_AMOUNT_SCALE);
}

function greatestCommonDivisor(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    [x, y] = [y, x % y];
  }
  return x;
}

/** Round an amount to the token precision accepted by the Soroban contract. */
export function roundToFundingPrecision(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return toBaseUnits(amount) / FUNDING_AMOUNT_SCALE;
}

/**
 * Slider bounds aligned with pool constraints. The step divides both the
 * minimum ticket and the fundable ceiling so every slider position (including
 * the maximum) is a valid on-chain amount.
 */
export function getFundingSliderConstraints(
  limits: FundingLimits
): FundingSliderConstraints | null {
  const max = maxFundableAmount(limits);
  if (max <= 0) return null;
  const min = Math.min(limits.minTicket, max);
  const minUnits = toBaseUnits(min);
  const maxUnits = toBaseUnits(max);
  const stepUnits = minUnits > 0 ? greatestCommonDivisor(minUnits, maxUnits) : 1;
  return {
    min: minUnits / FUNDING_AMOUNT_SCALE,
    max: maxUnits / FUNDING_AMOUNT_SCALE,
    step: (stepUnits || 1) / FUNDING_AMOUNT_SCALE,
  };
}

/** Snap an amount to the nearest valid slider position within the pool limits. */
export function snapFundingAmount(amount: number, limits: FundingLimits): number {
  const constraints = getFundingSliderConstraints(limits);
  if (!constraints) return 0;
  if (!Number.isFinite(amount)) return constraints.min;
  const clamped = Math.min(Math.max(amount, constraints.min), constraints.max);
  const steps = Math.round((clamped - constraints.min) / constraints.step);
  const snapped = constraints.min + steps * constraints.step;
  return roundToFundingPrecision(
    Math.min(Math.max(snapped, constraints.min), constraints.max)
  );
}

/** Serialize a snapped amount for the controlled funding input without float noise. */
export function formatFundingAmountInput(amount: number): string {
  if (!Number.isFinite(amount)) return "";
  return String(roundToFundingPrecision(amount));
}

export function clampFundingAmount(amount: number, limits: FundingLimits): number {
  if (!Number.isFinite(amount)) return 0;
  const ceiling = maxFundableAmount(limits);
  if (ceiling <= 0) return 0;
  return Math.min(Math.max(amount, Math.min(limits.minTicket, ceiling)), ceiling);
}

/**
 * True when funding `amount` would leave a remainder too small for anyone
 * else to take (dust). Such a fill has to be an all-or-nothing full fill.
 */
export function leavesDustRemainder(amount: number, limits: FundingLimits): boolean {
  const remainder = limits.remainingCapacity - amount;
  return remainder > EPSILON && remainder < limits.minTicket - EPSILON;
}

/**
 * Validate a funding amount against capacity, ticket size and balance.
 * Checks run cheapest-and-most-specific first so the investor sees the one
 * reason that actually blocks them.
 */
export function evaluateFundingAmount(
  raw: string | number,
  limits: FundingLimits
): FundingEvaluation {
  const amount = typeof raw === "number" ? raw : Number.parseFloat(String(raw).trim());

  if (!Number.isFinite(amount)) {
    return { ok: false, reason: "invalid", messageKey: "invalidAmount" };
  }
  if (amount <= 0) {
    return { ok: false, reason: "notPositive", messageKey: "invalidAmount", amount };
  }
  if (amount < limits.minTicket - EPSILON) {
    return {
      ok: false,
      reason: "belowMinTicket",
      messageKey: "minInvestment",
      values: { amount: limits.minTicket },
      amount,
    };
  }
  if (amount > limits.remainingCapacity + EPSILON) {
    return {
      ok: false,
      reason: "exceedsCapacity",
      messageKey: "exceedsCapacity",
      values: { amount: limits.remainingCapacity },
      amount,
    };
  }
  if (
    typeof limits.maxTicket === "number" &&
    limits.maxTicket > 0 &&
    amount > limits.maxTicket + EPSILON
  ) {
    return {
      ok: false,
      reason: "aboveMaxTicket",
      messageKey: "maxInvestment",
      values: { amount: limits.maxTicket },
      amount,
    };
  }
  if (leavesDustRemainder(amount, limits)) {
    return {
      ok: false,
      reason: "dustRemainder",
      messageKey: "dustRemainder",
      values: { amount: limits.remainingCapacity, min: limits.minTicket },
      amount,
    };
  }
  if (typeof limits.availableBalance === "number" && amount > limits.availableBalance + EPSILON) {
    return {
      ok: false,
      reason: "insufficientBalance",
      messageKey: "insufficientBalance",
      values: { amount: limits.availableBalance },
      amount,
    };
  }

  return { ok: true, amount };
}
