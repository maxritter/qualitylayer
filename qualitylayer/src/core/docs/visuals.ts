// Visuals are part of the document contract. One fence extraction feeds the App's renderer.

import { posix } from "node:path"
import { dashedName } from "../dashed-name.ts"
import { withTags } from "../spans.ts"
import type { Fence } from "./fence-scanner.ts"

export { extractFences, type Fence } from "./fence-scanner.ts"

/** What a self-contained page must not have; `artifact show` warns with the same list. */
export function networkUses(html: string): { line: number; what: string }[] {
  const found: { line: number; what: string }[] = []
  // Link destinations navigate on activation; they do not load an asset with the page.
  const links = withTags(html, /<(?:a|area)\b/i, (tag) =>
    tag.replace(/\bhref\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, (attribute) =>
      attribute.replace(/[^\r\n]/g, " "),
    ),
  )
  const loads = links.replace(
    /(\bsrcset\s*=\s*)(["'])([\s\S]*?)\2/gi,
    (_attribute, prefix: string, quote: string, candidates: string) =>
      prefix +
      quote +
      candidates.replace(/\bdata:image\/[\w.+-]+;base64,[a-z\d+/=]+/gi, (image) =>
        image.replace(/[^\r\n]/g, " "),
      ) +
      quote,
  )
  loads.split(/\r?\n/).forEach((line, index) => {
    const attributes = [...line.matchAll(NETWORK_ATTRIBUTE)].map(([, name = ""]) =>
      name.toLowerCase(),
    )
    for (const name of new Set(attributes))
      found.push({ line: index + 1, what: `a network URL in ${name}` })
    for (const { pattern, what } of NETWORK_PATTERNS)
      if (pattern.test(line)) found.push({ line: index + 1, what })
  })
  return found
}

function networkImport(line: string): boolean {
  if (/\bimport\s*\(["']\s*(?:https?:)?\/\//.test(line)) return true
  return line.split(";").some((statement) => {
    const start = statement.search(/\bimport/)
    return start >= 0 && /from\s*["']\s*(?:https?:)?\/\//.test(statement.slice(start + 6))
  })
}

const NETWORK_ATTRIBUTE = /\b(src|href|action|poster|data)\s*=\s*(?:["']\s*)?(?:https?:)?\/\//gi

const NETWORK_PATTERNS: { pattern: Pick<RegExp, "test">; what: string }[] = [
  {
    pattern: /(?<![A-Za-z0-9_$])url\(\s*(?:["']\s*)?(?:https?:)?\/\//i,
    what: "a network URL in url()",
  },
  { pattern: /\bsrcset\s*=\s*["'][^"']*(?:https?:)?\/\//i, what: "a network URL in srcset" },
  { pattern: /\bfetch\s*\(/, what: "a fetch() call" },
  { pattern: /\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b/, what: "a network API" },
  { pattern: { test: networkImport }, what: "a network import" },
  { pattern: /@import\s+(?:url\(["']?\s*|["']\s*)?(?:https?:)?\/\//i, what: "a network @import" },
]

/**
 * The path named by an artifact fence, or an error when it may not be used: an artifact of the task
 * (`artifacts/<name>.html`).
 */
export function artifactPath(fence: Fence): { path: string } | { error: string } {
  const lines = fence.body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "")
  if (lines.length !== 1) return { error: "an artifact fence holds exactly one relative path" }
  const path = lines[0] ?? ""
  const clean = posix.normalize(path.replaceAll("\\", "/"))
  const inside = /^(?:artifacts|design)\/[^/]+$/.test(clean)
  if (path.startsWith("/") || clean.startsWith("..") || !inside) {
    return { error: `"${path}" must be a relative path inside artifacts/` }
  }
  if (!clean.endsWith(".html")) return { error: `"${path}" must be an .html file` }
  return { path: clean }
}

/** The name of the page a "show me <topic>" answer may make. */
export function showMeName(topic: string): string {
  return `show-me-${dashedName(topic, 40) || "view"}`
}
