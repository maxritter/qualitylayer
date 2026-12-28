import { firstTag, tagsOf } from "../spans.ts"
import { isLineText, skipWhitespace } from "../text-boundaries.ts"

export type ArtifactSection = { label: string; id: string }

export type ArtifactMeta = {
  title: string
  /** The one-line purpose, from `<meta name="description">`. */
  purpose: string
  /** What the last update changed, from `<meta name="ql:changed">`; null when it says nothing. */
  changed: string | null
  sections: ArtifactSection[]
  /** The width the page is drawn for, from `<meta name="viewport" content="width=…">`; null for none. */
  width: number | null
  /** The heading the page picker lists it under, from `<meta name="ql:group">`; null for none. */
  group?: string | null
  /** The group is a closed fold in the picker (`<meta name="ql:group-folded" content="true">`). */
  groupFolded?: boolean
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  middot: "·",
  mdash: "—",
  ndash: "–",
  hellip: "…",
}

export function decodeHtmlEntities(text: string): string {
  const once = (value: string) =>
    value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] === "#") {
        const n =
          code[1] === "x" || code[1] === "X"
            ? Number.parseInt(code.slice(2), 16)
            : Number(code.slice(1))
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole
      }
      return ENTITIES[code.toLowerCase()] ?? whole
    })
  const first = once(text)
  return first.includes("&") ? once(first) : first
}

const decode = decodeHtmlEntities

export const escapeAttr = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")

export const escapeText = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

/** The value of one attribute in a tag's text, or null. */
export function attr(tag: string, name: string): string | null {
  const match = tag.match(
    new RegExp(
      `\\s${name.replace(/[.:]/g, "\\$&")}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
      "i",
    ),
  )
  if (match === null) return null
  return decode(match[1] ?? match[2] ?? match[3] ?? "")
}

/** The head of the page, where the metadata is; the whole text when it has no head. */
export const headOf = (html: string): string => {
  const end = html.search(/<\/head\s*>|<body[\s>]/i)
  return end === -1 ? html : html.slice(0, end)
}

/** The content of `<meta name="<name>">`, or null. */
export function metaContent(html: string, name: string): string | null {
  for (const tag of tagsOf(headOf(html), /<meta\b/i)) {
    if ((attr(tag, "name") ?? "").toLowerCase() === name.toLowerCase()) return attr(tag, "content")
  }
  return null
}

/** The page's sections the App can jump to: elements with `data-screen-label` and an id, in order. */
export function artifactSections(html: string): ArtifactSection[] {
  const sections: ArtifactSection[] = []
  const seen = new Set<string>()
  for (const tag of tagsOf(html, /<[a-zA-Z]/)) {
    if (!tag.includes("data-screen-label")) continue
    const label = (attr(tag, "data-screen-label") ?? "").trim()
    const id = (attr(tag, "id") ?? "").trim()
    if (label === "" || id === "" || seen.has(id)) continue
    seen.add(id)
    sections.push({ label, id })
  }
  return sections
}

const TITLE_ACRONYM = /\b(?:ui|ux|api|cli|pr|sse|sql|html|pdf|css|url|id|dlq|sla|rpc)\b/gi

/** "settings-page" → "Settings page", "dlq-replay-ui" → "DLQ replay UI": acronym-aware artifact fallback title. */
export function titleOfName(name: string): string {
  const clean = (name.split("/").pop() ?? name)
    .replace(/\.(?:html?|mmd|mermaid)$/i, "")
    .replace(/[-_]+/g, " ")
    .trim()
  if (clean === "") return "Artifact"
  return (clean.charAt(0).toUpperCase() + clean.slice(1)).replace(TITLE_ACRONYM, (m) =>
    m.toUpperCase(),
  )
}

/** The words between the first `<title>` and its end. */
function titleText(head: string): string {
  const tag = firstTag(head, /<title/i)
  const text = tag === null ? "" : head.slice(tag.to)
  const end = text.search(/<\/title>/i)
  return end === -1 ? "" : text.slice(0, end)
}

export function artifactMeta(html: string, fallbackName = ""): ArtifactMeta {
  const title = decode(titleText(headOf(html)).replace(/\s+/g, " ").trim())
  const changed = (metaContent(html, "ql:changed") ?? "").trim()
  const viewport = metaContent(html, "viewport") ?? ""
  const group = decode((metaContent(html, "ql:group") ?? "").replace(/\s+/g, " ").trim())
  const width = Number(viewport.match(/(?:^|[\s,])width\s*=\s*(\d{3,5})\b/)?.[1] ?? Number.NaN)
  return {
    title: title !== "" ? title : titleOfName(fallbackName),
    purpose: (metaContent(html, "description") ?? "").replace(/\s+/g, " ").trim(),
    changed: changed !== "" ? changed : null,
    sections: artifactSections(html),
    width: Number.isFinite(width) && width >= 320 && width <= 4000 ? width : null,
    group: group !== "" ? group : null,
    groupFolded: group !== "" && (metaContent(html, "ql:group-folded") ?? "").trim() === "true",
  }
}

/**
 * The wireframe template for one screen, or for two side by side (`options`): the second screen
 * stands between `options:start` and `options:end` comments, which go either way.
 */
export function wireframePage(template: string, options: boolean): string {
  return options
    ? template.replace(/<!-- options:(?:start|end) -->\n?/g, "")
    : template.replace(/<!-- options:start -->[\s\S]*?<!-- options:end -->\n?/g, "")
}

/** The parts of a section's label: "3 Plan · 03-plan.md" is number 3, "Plan · 03-plan.md". */
export function labelParts(label: string): { n: string | null; text: string } {
  const prefix = /^\d+[a-z]?/.exec(label)?.[0]
  if (prefix) {
    let start = skipWhitespace(label, prefix.length)
    if (start === label.length && start > prefix.length + 1) start--
    const text = label.slice(start)
    if (start > prefix.length && text !== "" && isLineText(text)) return { n: prefix, text }
  }
  return { n: null, text: label }
}
