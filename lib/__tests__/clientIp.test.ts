import { describe, it, expect } from "vitest";
import {
  resolveClientIp,
  getTrustedProxyHops,
  ClientIpConfigError,
} from "../clientIp";

const h = (xff?: string) =>
  new Headers(xff === undefined ? {} : { "x-forwarded-for": xff });

describe("resolveClientIp", () => {
  it("ignores a spoofed leftmost XFF entry with 1 trusted hop", () => {
    expect(resolveClientIp(h("6.6.6.6, 203.0.113.9"), 1)).toBe("203.0.113.9");
  });
  it("honours multiple trusted hops", () => {
    expect(resolveClientIp(h("6.6.6.6, 203.0.113.9, 10.0.0.1"), 2)).toBe("203.0.113.9");
  });
  it("supports IPv6, bracketed and with ports", () => {
    expect(resolveClientIp(h("2001:DB8::1"), 1)).toBe("2001:db8::1");
    expect(resolveClientIp(h("[2001:db8::2]:443"), 1)).toBe("2001:db8::2");
    expect(resolveClientIp(h("203.0.113.9:5555"), 1)).toBe("203.0.113.9");
  });
  it("returns a per-request-unique key when the header is missing", () => {
    const a = resolveClientIp(h(), 1);
    const b = resolveClientIp(h(), 1);
    expect(a).toMatch(/^unresolved:/);
    expect(a).not.toBe(b);
  });
  it("returns a unique key for malformed values or too few entries", () => {
    expect(resolveClientIp(h("garbage"), 1)).toMatch(/^unresolved:/);
    expect(resolveClientIp(h("1.2.3.4"), 2)).toMatch(/^unresolved:/);
    expect(resolveClientIp(h(","), 1)).toMatch(/^unresolved:/);
  });
  it("ignores XFF entirely when 0 hops are trusted", () => {
    expect(resolveClientIp(h("203.0.113.9"), 0)).toMatch(/^unresolved:/);
  });
});

describe("getTrustedProxyHops", () => {
  it("defaults to 1 when unset", () => {
    expect(getTrustedProxyHops(undefined)).toBe(1);
  });
  it("parses valid values", () => {
    expect(getTrustedProxyHops("0")).toBe(0);
    expect(getTrustedProxyHops(" 3 ")).toBe(3);
  });
  it.each(["", "abc", "-1", "1.5", "11"])("throws a typed error for %j", (v) => {
    try {
      getTrustedProxyHops(v);
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(ClientIpConfigError);
      expect((e as ClientIpConfigError).code).toBe("INVALID_TRUSTED_PROXY_HOPS");
    }
  });
});
