import { describe, it, expect } from "vitest";
import { GET } from "../route";
import { CSRF_COOKIE, CSRF_COOKIE_MAX_AGE_SECONDS } from "@/lib/csrf";

describe("GET /api/auth/csrf headers (#1336)", () => {
  it("sends Cache-Control: no-store", async () => {
    const res = await GET();
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("sets a bounded cookie lifetime via Max-Age", async () => {
    const setCookie = ((await GET()).headers.get("set-cookie") ?? "").toLowerCase();
    expect(setCookie).toContain(CSRF_COOKIE);
    expect(setCookie).toContain(`max-age=${CSRF_COOKIE_MAX_AGE_SECONDS}`);
  });
});
