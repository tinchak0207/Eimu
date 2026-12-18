/**
 * HTML 组件片段 → 栅格图（P0 预览用 SVG foreignObject；P1 导出同一路径）。
 * 规则：只允许静态 HTML + CSS。<script>、事件属性、外链（http(s)/协议相对 url、@import）一律剥掉并上报，
 * 不静默放行；占位符 {{key}} 用 props 转义后替换。
 */
export interface SanitizedComponent {
  html: string
  css: string
  /** 被剥掉的内容类别（非空 → 片段上要告诉用户） */
  stripped: string[]
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

export function sanitizeComponent(component: { html: string; css?: string; script?: string }, props: Record<string, unknown>): SanitizedComponent {
  const stripped = new Set<string>()
  let html = component.html ?? ""
  let css = component.css ?? ""
  if (component.script) stripped.add("script")

  html = html.replace(/<script[\s\S]*?(<\/script>|$)/gi, () => (stripped.add("script"), ""))
  html = html.replace(/<(iframe|object|embed|link|meta|base|form)\b[^>]*>(\s*<\/\1>)?/gi, (_m, tag: string) => (stripped.add(tag.toLowerCase()), ""))
  html = html.replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, () => (stripped.add("event_handler"), ""))
  html = html.replace(/\s(src|href|xlink:href|poster)\s*=\s*("\s*(https?:)?\/\/[^"]*"|'\s*(https?:)?\/\/[^']*'|(https?:)?\/\/[^\s>]+)/gi, () => (stripped.add("external_url"), ""))
  html = html.replace(/javascript:/gi, () => (stripped.add("javascript_url"), ""))

  const cleanCss = (c: string) =>
    c
      .replace(/@import[^;]*;?/gi, () => (stripped.add("css_import"), ""))
      .replace(/url\(\s*(['"]?)\s*(https?:)?\/\/[^)]*\)/gi, () => (stripped.add("external_url"), "none"))
      .replace(/expression\([^)]*\)/gi, () => (stripped.add("css_expression"), ""))
  css = cleanCss(css)
  html = html.replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/gi, (_m, a: string, body: string, c: string) => `${a}${cleanCss(body)}${c}`)
  html = html.replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/gi, (m) => cleanCss(m))

  html = html.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, key: string) => {
    const v = key.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), props)
    return v === undefined || v === null ? "" : escapeHtml(String(v))
  })
  return { html, css, stripped: [...stripped] }
}

/** 拼成 data: SVG（foreignObject 内放 XHTML）。宽高为输出像素。 */
export function componentToSvg(c: SanitizedComponent, width: number, height: number): string {
  const body = `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${width}px;height:${height}px;position:relative;overflow:hidden"><style>${c.css}</style>${xhtmlish(c.html)}</div>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject x="0" y="0" width="${width}" height="${height}">${body}</foreignObject></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

/** foreignObject 内是 XML 解析：把常见的 HTML 空元素写成自闭合，避免整张图解析失败。 */
function xhtmlish(html: string): string {
  return html.replace(/<(br|hr|img|input|meta|link)\b([^>]*?)\s*\/?>/gi, "<$1$2/>")
}
