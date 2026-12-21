import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { verifyCsrf, CSRF_COOKIE, CSRF_HEADER } from "../csrf";

const req = (cookie?: string, header?: string) => {
  const headers = new Headers();
  if (cookie !== undefined) headers.set("cookie", `${CSRF_COOKIE}=${cookie}`);
  if (header !== undefined) headers.set(CSRF_HEADER, header);
  return new NextRequest("http://localhost/api/x", { method: "POST", headers });
};

describe("verifyCsrf", () => {
  it("accepts matching tokens", () => {
    expect(verifyCsrf(req("abc", "abc"))).toBeNull();
  });
  it("keeps the 403 'CSRF token mismatch' response", async () => {
    const res = verifyCsrf(req("abc", "abd"));
    expect(res?.status).toBe(403);
    expect((await res!.json()).error).toBe("CSRF token mismatch");
  });
  it("keeps the 403 'CSRF token missing' response", async () => {
    const res = verifyCsrf(req("abc"));
    expect(res?.status).toBe(403);
    expect((await res!.json()).error).toBe("CSRF token missing");
  });
});
