/**
 * Runtime-safe site URL detection.
 *
 * 优先级：
 *   1. NEXT_PUBLIC_SITE_URL / SITE_URL 环境变数
 *   2. 硬编码 fallback https://www.eimu.dev
 */

// 页面主域名必须与边缘实际直出 200 的域名一致：nginx 把 eimu.dev 的页面 GET 301 到 www，
// canonical／sitemap 若写 apex，GSC 整批判「Page with redirect」（2026-12-03，242 页）。
const FALLBACK_URL = "https://www.eimu.dev";

/** 机器接口（B 端 /v1、MCP、OAuth 资源标识）对外仍是 apex，nginx 对这些路径直出不转址。 */
export const API_ORIGIN = "https://eimu.dev";

export function getSiteUrlFromEnv(): string {
  const candidate = (process.env.NEXT_PUBLIC_SITE_URL ?? process.env.SITE_URL ?? FALLBACK_URL).replace(/\/+$/, "");
  if (!candidate.startsWith("http://") && !candidate.startsWith("https://")) return FALLBACK_URL;
  try {
    new URL(candidate);
  } catch {
    return FALLBACK_URL;
  }
  return candidate;
}

/** 从 NextRequest 取得 site URL（API Route handler 用）。 */
export function getSiteUrlFromRequest(request: Request): string {
  const url = new URL(request.url);
  return `${url.protocol}//${url.host}`;
}

/**
 * Canonical site URL for metadata, sitemap, robots, and structured data.
 *
 * Always returns the configured public domain, regardless of which
 * hostname the request arrived on. This ensures Google sees a single canonical
 * domain and avoids duplicate-indexing across eimu.dev / image.tinchak0207.xyz.
 */
export async function getSiteUrl(): Promise<string> {
  return getSiteUrlFromEnv();
}