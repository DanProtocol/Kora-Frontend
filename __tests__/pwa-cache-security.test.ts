import { mkdtempSync, mkdirSync, rmSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { createRequire } from "module";
import { describe, it, expect, beforeAll, vi } from "vitest";

// The next-intl plugin resolves its own path through `document` when there is
// one, which breaks under jsdom, so load the config as Node does.
vi.stubGlobal("document", undefined);
const nextConfig = createRequire(import.meta.url)("../next.config.js");
vi.unstubAllGlobals();

const ORIGIN = "https://app.kora.example";

interface CacheRule {
  urlPattern: RegExp | string | ((context: object) => unknown);
  handler: string;
  method?: string;
  options?: { cacheName?: string; plugins?: object[] };
}

/**
 * The rules next-pwa really hands to Workbox: run the config's webpack hook and
 * read them off the GenerateSW plugin. Rules that next-pwa ignores or adds are
 * therefore covered too. Uses a temp dir, because next-pwa deletes old workers.
 */
function loadRules(): CacheRule[] {
  const dir = mkdtempSync(path.join(tmpdir(), "kora-pwa-"));
  mkdirSync(path.join(dir, "public"));
  class Plugin {}
  const resolved = (nextConfig as any).webpack(
    { context: dir, plugins: [], resolve: {}, entry: async () => ({}), output: { publicPath: "/_next/" } },
    {
      dir,
      dev: false,
      isServer: false,
      buildId: "test",
      config: { basePath: "", pageExtensions: ["tsx"], typescript: {} },
      webpack: { DefinePlugin: Plugin, EnvironmentPlugin: Plugin, EntryPlugin: Plugin },
    },
  );
  rmSync(dir, { recursive: true });
  const generateSW = resolved.plugins.find((p: any) => p.constructor.name === "GenerateSW");
  return generateSW.config.runtimeCaching;
}

/**
 * Find the first matching rule the way workbox-routing 7 does:
 *  - a string is resolved to an absolute URL and compared with the full href;
 *  - a RegExp is tested on the full href, and for a cross-origin URL the match
 *    must start at index 0;
 *  - a function is called with { url, sameOrigin, request }. It is rebuilt from
 *    its source, as in sw.js, so using an outside variable throws here.
 */
function matchRule(rules: CacheRule[], target: string, init: { method?: string; mode?: string } = {}) {
  const url = new URL(target, ORIGIN);
  const sameOrigin = url.origin === ORIGIN;
  const request = { method: "GET", mode: "cors", url: url.href, ...init };
  return rules.find(({ urlPattern, method = "GET" }) => {
    if (method !== request.method) return false;
    if (typeof urlPattern === "string") return new URL(urlPattern, ORIGIN).href === url.href;
    if (urlPattern instanceof RegExp) {
      const result = urlPattern.exec(url.href);
      return !!result && (sameOrigin || result.index === 0);
    }
    return new Function(`return (${urlPattern.toString()})`)()({ url, sameOrigin, request });
  });
}

describe("PWA Cache Security Unit Tests", () => {
  it("configures no-store Cache-Control headers for sensitive routes", async () => {
    const configObj = (nextConfig as any).default || nextConfig;
    if (typeof configObj.headers === "function") {
      const headersList = await configObj.headers();
      expect(Array.isArray(headersList)).toBe(true);

      const sensitiveHeaderRules = headersList.filter((rule: any) =>
        rule.source.includes("dashboard") ||
        rule.source.includes("transactions") ||
        rule.source.includes("invoice/create") ||
        rule.source.includes("api")
      );

      expect(sensitiveHeaderRules.length).toBeGreaterThan(0);

      const noStoreRule = sensitiveHeaderRules.find((rule: any) => {
        const cacheHeader = rule.headers.find((h: any) => h.key === "Cache-Control");
        return cacheHeader && cacheHeader.value.includes("no-store");
      });

      expect(noStoreRule).toBeDefined();
    }
  });

  it("ensures Service Worker sw.js is configured with no-cache headers", async () => {
    const configObj = (nextConfig as any).default || nextConfig;
    if (typeof configObj.headers === "function") {
      const headersList = await configObj.headers();
      const swRule = headersList.find((rule: any) => rule.source === "/sw.js");
      expect(swRule).toBeDefined();
      const cacheHeader = swRule.headers.find((h: any) => h.key === "Cache-Control");
      expect(cacheHeader.value).toContain("no-cache");
    }
  });
});

describe("PWA runtime caching rules", () => {
  let rules: CacheRule[];
  beforeAll(() => {
    rules = loadRules();
  });

  const cacheFor = (target: string, init?: { method?: string; mode?: string }) =>
    matchRule(rules, target, init)?.options?.cacheName;

  it.each([
    "/api/upload",
    "/api/upload?cid=Qm123",
    "/api/auth/challenge",
    "/api",
    "/dashboard",
    "/dashboard/sme",
    "/dashboard/investor?tab=positions&_rsc=abc",
    "/transactions",
    "/transactions?next=/marketplace/1",
    "/invoice/create",
    "/invoice/create?step=2",
    "/DASHBOARD/sme",
  ])("never caches %s, nor serves the offline page for it", (target) => {
    for (const mode of ["cors", "navigate"]) {
      const rule = matchRule(rules, target, { mode });
      expect(rule).toBe(rules[0]);
      expect(rule?.handler).toBe("NetworkOnly");
      expect(rule?.options).toBeUndefined();
    }
  });

  it.each([
    ["/marketplace", "marketplace-page"],
    ["/marketplace/1", "marketplace-page"],
    ["/marketplace/1?ref=share", "marketplace-page"],
    ["/marketplace?categories=technology&redirect=/dashboard", "marketplace-page"],
    ["/", "home-page"],
    ["/?utm_source=x", "home-page"],
    ["/manifest.json", "pwa-manifest-v1"],
    ["/_next/static/chunks/main-abc.js", "next-static-assets-v1"],
    ["/_next/image?url=%2Flogo.png&w=64&q=75", "next-image-cache-v1"],
    ["/icons/icon-192.png", "static-public-v1"],
    ["/wallets/freighter.svg", "static-public-v1"],
    ["/og-image.png", "static-public-v1"],
    ["/favicon.ico?v=2", "static-public-v1"],
  ])("caches %s in %s", (target, cacheName) => {
    expect(cacheFor(target)).toBe(cacheName);
    expect(cacheFor(target, { mode: "navigate" })).toBe(cacheName);
  });

  it("serves marketplace and home pages stale-while-revalidate", () => {
    expect(matchRule(rules, "/marketplace/1")?.handler).toBe("StaleWhileRevalidate");
    expect(matchRule(rules, "/")?.handler).toBe("StaleWhileRevalidate");
  });

  it.each([
    "/apiary",
    "/dashboards",
    "/transactions-export",
    "/invoice/created",
    "/marketplaces",
    "/marketplace-old",
    "/marketplace/1/edit",
    "/wallets-old",
    "/icons",
    "/og-image.png.html",
    "/settings",
    "/secondary",
    "/analytics",
    "/es/dashboard/sme",
    "/es/marketplace",
    "/x/_next/static/a.js",
  ])("matches no caching rule for %s, only the offline page rule", (target) => {
    expect(matchRule(rules, target)).toBeUndefined();

    const navigation = matchRule(rules, target, { mode: "navigate" });
    expect(navigation?.handler).toBe("NetworkOnly");
    expect(navigation?.options?.cacheName).toBeUndefined();
    expect(navigation?.options?.plugins?.[0]).toHaveProperty("handlerDidError");
  });

  it.each([
    "https://evil.example/api/upload",
    "https://evil.example/dashboard/sme",
    "https://evil.example/marketplace/1",
    "https://evil.example/",
    "https://evil.example/_next/static/a.js",
    "https://evil.example/icons/a.png",
    "https://evil.example/manifest.json",
    "https://app.kora.example.evil.example/marketplace",
    "http://app.kora.example/marketplace",
    "https://evil.example/?u=https://ipfs.io/ipfs/Qm1",
    "https://horizon-testnet.stellar.org/accounts/G123",
  ])("matches nothing for the foreign URL %s", (target) => {
    expect(matchRule(rules, target)).toBeUndefined();
    expect(matchRule(rules, target, { mode: "navigate" })).toBeUndefined();
  });

  it.each([
    ["https://gateway.pinata.cloud/ipfs/Qm1", "ipfs-assets"],
    ["https://ipfs.io/ipfs/Qm1?filename=a.png", "ipfs-assets"],
    ["https://cloudflare-ipfs.com/ipfs/Qm1", "ipfs-assets"],
    ["https://dweb.link/ipfs/Qm1", "ipfs-assets"],
    ["https://bafy123.ipfs.dweb.link/a.png", "ipfs-assets"],
    ["https://fonts.googleapis.com/css2?family=Inter", "google-fonts-stylesheets-v1"],
    ["https://fonts.gstatic.com/s/inter.woff2", "google-fonts-webfonts-v1"],
  ])("keeps the cross-origin rule for %s", (target, cacheName) => {
    expect(cacheFor(target)).toBe(cacheName);
  });

  it("leaves non-GET requests to the network", () => {
    expect(matchRule(rules, "/api/upload", { method: "POST" })).toBeUndefined();
    expect(matchRule(rules, "/marketplace", { method: "POST" })).toBeUndefined();
  });
});
