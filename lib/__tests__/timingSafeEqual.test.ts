import { describe, it, expect } from "vitest";
import { timingSafeEqual } from "../timingSafeEqual";

describe("timingSafeEqual", () => {
  it("returns true for equal strings", () => {
    expect(timingSafeEqual("secret-token", "secret-token")).toBe(true);
  });
  it("returns false for unequal same-length strings", () => {
    expect(timingSafeEqual("secret-token", "secret-tokeN")).toBe(false);
  });
  it("returns false for different-length strings, including prefixes", () => {
    expect(timingSafeEqual("secret", "secret-token")).toBe(false);
    expect(timingSafeEqual("secret-token", "secret")).toBe(false);
  });
  it("never treats empty strings as equal", () => {
    expect(timingSafeEqual("", "")).toBe(false);
    expect(timingSafeEqual("", "x")).toBe(false);
    expect(timingSafeEqual("x", "")).toBe(false);
  });
  it("handles unicode", () => {
    expect(timingSafeEqual("tökén-🔑", "tökén-🔑")).toBe(true);
    expect(timingSafeEqual("tökén-🔑", "token-🔑")).toBe(false);
  });
});
