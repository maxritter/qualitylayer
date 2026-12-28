import { dirname } from "node:path"
import { attrsOf, replaceAsync, styleText, withAttr } from "./pack-assets.ts"
import type { Packer } from "./pack-resolver.ts"
import { type PageTag, tagsNamingFiles } from "./pack-scan.ts"
import { packScript } from "./pack-scripts.ts"

const CSS_IMPORT =
  /@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^()\s]+))\s*\)|url\(\s*\)|"([^"]*)"|'([^']*)')([^;]*);?/gi
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^()\s'"]+))\s*\)|url\(\s*\)/gi

async function inlineCssImport(
  packer: Packer,
  match: RegExpMatchArray,
  fromDir: string,
  depth: number,
): Promise<string> {
  const ref = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? ""
  const found = await packer.resolve(fromDir, ref)
  if (found.kind === "network") {
    packer.drop(ref, "stylesheet")
    return ""
  }
  if (found.kind === "keep") return match[0]
  if (found.kind === "left") return `/* ${packer.leave(ref, found.why, "stylesheet")} */`
  if (depth >= 5) return `/* ${packer.leave(ref, "imports nested too deep", "stylesheet")} */`
  const text = await packer.text(found)
  return typeof text === "string"
    ? packCss(packer, text, dirname(found.path), depth + 1)
    : `/* ${packer.leave(ref, text.why, "stylesheet")} */`
}

/** A stylesheet's text with `@import` inlined and every `url()` made a `data:` URL. */
export async function packCss(
  packer: Packer,
  css: string,
  fromDir: string,
  depth = 0,
): Promise<string> {
  let out = await replaceAsync(css, CSS_IMPORT, (m) => inlineCssImport(packer, m, fromDir, depth))
  out = await replaceAsync(out, CSS_URL, async (m) => {
    const ref = m[1] ?? m[2] ?? m[3] ?? ""
    const made = await packer.dataUrl(fromDir, ref)
    if (made === null) return m[0]
    return "url" in made ? `url("${made.url}")` : `url("")/* ${made.comment} */`
  })
  return styleText(out)
}

async function packStylesheetLink(
  packer: Packer,
  whole: string,
  href: string,
  media: string | undefined,
): Promise<string> {
  const found = await packer.resolve(packer.root, href)
  if (found.kind === "network") {
    packer.drop(href, "stylesheet")
    return ""
  }
  if (found.kind !== "file")
    return found.kind === "keep"
      ? whole
      : `<!-- ql:pack ${packer.leave(href, found.why, "stylesheet")} -->`
  const text = await packer.text(found)
  if (typeof text !== "string")
    return `<!-- ql:pack ${packer.leave(href, text.why, "stylesheet")} -->`
  const mediaAttr = media !== undefined ? ` media="${media.replaceAll('"', "&quot;")}"` : ""
  return `<style${mediaAttr}>${await packCss(packer, text, dirname(found.path))}</style>`
}

async function packLinkTag(
  packer: Packer,
  whole: string,
  attrs: Map<string, string>,
): Promise<string> {
  const rel = (attrs.get("rel") ?? "").toLowerCase().split(/\s+/)
  const href = attrs.get("href")
  if (href === undefined) return whole
  if (rel.includes("stylesheet")) return packStylesheetLink(packer, whole, href, attrs.get("media"))
  if (rel.some((r) => r === "icon" || r === "apple-touch-icon" || r === "shortcut")) {
    const made = await packer.dataUrl(packer.root, href)
    if (made === null) return whole
    return "url" in made ? withAttr(whole, "href", made.url) : `<!-- ql:pack ${made.comment} -->`
  }
  // Preloads, prefetches and the like would only be blocked.
  return /^(?:preload|prefetch|preconnect|dns-prefetch|modulepreload)$/.test(rel[0] ?? "")
    ? ""
    : whole
}

async function packSrcset(packer: Packer, srcset: string): Promise<string> {
  const parts: string[] = []
  for (const candidate of srcset.split(",")) {
    const [url, ...rest] = candidate.trim().split(/\s+/)
    if (url === undefined || url === "") continue
    const made = await packer.dataUrl(packer.root, url)
    parts.push(made !== null && "url" in made ? [made.url, ...rest].join(" ") : candidate.trim())
  }
  return parts.join(", ")
}

async function packTag(
  packer: Packer,
  whole: string,
  name: string,
  rawAttrs: string,
): Promise<string> {
  const attrs = attrsOf(rawAttrs)
  if (name === "link") return packLinkTag(packer, whole, attrs)
  let out = whole
  for (const attrName of ["src", "poster"]) {
    const value = attrs.get(attrName)
    if (value === undefined) continue
    const made = await packer.dataUrl(packer.root, value)
    if (made === null) continue
    if ("comment" in made) return `<!-- ql:pack ${made.comment} -->`
    out = withAttr(out, attrName, made.url)
  }
  const srcset = attrs.get("srcset")
  return srcset === undefined ? out : withAttr(out, "srcset", await packSrcset(packer, srcset))
}

function packPageTag(
  packer: Packer,
  { whole, name, attrs, inner }: PageTag,
  deferred: string[],
): Promise<string> | string {
  if (name === "") return whole
  if (name === "script") return packScript(packer, whole, attrs, inner, deferred)
  if (name === "style")
    return packCss(packer, inner, packer.root).then((css) => `<style${attrs}>${css}</style>`)
  return packTag(packer, whole, name, attrs)
}

/** The page: tags in order, with what each one points at read into it. */
export async function packHtmlPage(packer: Packer, html: string): Promise<string> {
  const deferred: string[] = []
  const out: string[] = []
  let last = 0
  for (const tag of tagsNamingFiles(html)) {
    out.push(html.slice(last, tag.index), await packPageTag(packer, tag, deferred))
    last = tag.index + tag.whole.length
  }
  const body = out.join("") + html.slice(last)
  if (deferred.length === 0) return body
  const at = body.toLowerCase().lastIndexOf("</body")
  const scripts = deferred.join("")
  return at === -1 ? `${body}${scripts}` : `${body.slice(0, at)}${scripts}${body.slice(at)}`
}
