import { describe, it, expect } from "vitest";
import {
  formatFundingAmountInput,
  getFundingSliderConstraints,
  snapFundingAmount,
  type FundingLimits,
} from "../partialFill";

const limits = (overrides: Partial<FundingLimits> = {}): FundingLimits => ({
  remainingCapacity: 10_000,
  minTicket: 1_000,
  maxTicket: 8_000,
  ...overrides,
});

describe("getFundingSliderConstraints", () => {
  it("bounds the slider by min ticket, max ticket and remaining capacity", () => {
    expect(getFundingSliderConstraints(limits())).toEqual({
      min: 1_000,
      max: 8_000,
      step: 1_000,
    });
  });

  it("returns null when there is no capacity left", () => {
    expect(getFundingSliderConstraints(limits({ remainingCapacity: 0 }))).toBeNull();
  });

  it("uses the greatest common step so both ends stay reachable", () => {
    expect(
      getFundingSliderConstraints(
        limits({ remainingCapacity: 5_050, maxTicket: 5_050, minTicket: 1_000 })
      )
    ).toEqual({ min: 1_000, max: 5_050, step: 50 });
  });
});

describe("snapFundingAmount", () => {
  it("snaps to the nearest valid step", () => {
    expect(snapFundingAmount(1_234, limits())).toBe(1_000);
    expect(snapFundingAmount(1_600, limits())).toBe(2_000);
  });

  it("clamps below the minimum and above the ceiling", () => {
    expect(snapFundingAmount(10, limits())).toBe(1_000);
    expect(snapFundingAmount(99_999, limits())).toBe(8_000);
  });

  it("respects on-chain token precision", () => {
    const tiny = limits({ remainingCapacity: 0.2, maxTicket: 0.2, minTicket: 0.01 });
    expect(getFundingSliderConstraints(tiny)?.step).toBeCloseTo(0.01, 7);
    expect(snapFundingAmount(0.123456789, tiny)).toBe(0.12);
  });
});

describe("formatFundingAmountInput", () => {
  it("formats snapped values without floating-point noise", () => {
    expect(formatFundingAmountInput(1_600)).toBe("1600");
    expect(formatFundingAmountInput(0.1 + 0.2)).toBe("0.3");
  });
});
