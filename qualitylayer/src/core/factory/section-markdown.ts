// Component data read from a section's own Markdown: its `ql-data` fence, or its bullets, rows and
// diagram. Browser-safe.
import { separatedLineTail, skipWhitespace } from "../text-boundaries.ts"

export function extractQlDataFence(markdown: string): {
  found: boolean
  raw: string
  line: number
} {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n")
  let opening: { marker: string; startLine: number } | null = null
  const collected: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ""
    if (opening === null) {
      const match = /^\s{0,3}(`{3,}|~{3,})\s*ql-data(?:\s+\S+)?\s*$/.exec(line)
      const fence = match?.[1]
      const fenceChar = fence?.[0]
      if (fence && fenceChar) {
        opening = { marker: fenceChar.repeat(fence.length), startLine: i + 1 }
      }
    } else {
      const closePattern = new RegExp(
        `^\\s{0,3}${opening.marker[0]}{${opening.marker.length},}\\s*$`,
      )
      if (closePattern.test(line)) {
        return { found: true, raw: collected.join("\n"), line: opening.startLine }
      }
      collected.push(line)
    }
  }
  return { found: false, raw: "", line: 1 }
}

/** `^\s*[-*]`: the index after a line's list marker, or -1. */
function bulletMarkerEnd(line: string): number {
  const at = skipWhitespace(line, 0)
  const marker = line.charAt(at)
  return marker === "-" || marker === "*" ? at + 1 : -1
}

/** `^\s*[-*]\s+\*\*([^*]+)\*\*\s*[:—-]\s*(.+)$`, matched in one pass. */
function keyRowOf(line: string): { label: string; value: string } | null {
  const marker = bulletMarkerEnd(line)
  if (marker === -1) return null
  const open = skipWhitespace(line, marker)
  if (open === marker || !line.startsWith("**", open)) return null
  const close = line.indexOf("*", open + 2)
  if (close <= open + 2 || line.charAt(close + 1) !== "*") return null
  const separator = skipWhitespace(line, close + 2)
  if (separator >= line.length || !":—-".includes(line.charAt(separator))) return null
  const value = separatedLineTail(line, separator + 1, 0)
  return value === null ? null : { label: line.slice(open + 2, close), value }
}

/** `^\s*[-*]\s+(.+)$`, matched in one pass. */
function bulletTextOf(line: string): string | null {
  const marker = bulletMarkerEnd(line)
  return marker === -1 ? null : separatedLineTail(line, marker, 1)
}

/** `^\s*\d+\.\s+(.+)$`, matched in one pass. */
function numberedTextOf(line: string): string | null {
  const start = skipWhitespace(line, 0)
  let end = start
  while (end < line.length && line.charAt(end) >= "0" && line.charAt(end) <= "9") end++
  if (end === start || line.charAt(end) !== ".") return null
  return separatedLineTail(line, end + 1, 1)
}

export function parseMarkdownData(markdown: string): Record<string, unknown> {
  const text = markdown.replace(/\r\n?/g, "\n").trim()
  const lines = text.split("\n")
  const bullets: string[] = []
  const numbered: string[] = []
  const keyRows: Array<{ label: string; value: string }> = []
  for (const line of lines) {
    const kv = keyRowOf(line)
    if (kv) {
      keyRows.push({ label: kv.label.trim(), value: kv.value.trim() })
      continue
    }
    const b = bulletTextOf(line)
    if (b) {
      bullets.push(b.trim())
      continue
    }
    const n = numberedTextOf(line)
    if (n) numbered.push(n.trim())
  }
  const mermaidMatch = /```mermaid\n([\s\S]*?)```/.exec(text)
  return {
    text,
    bullets,
    numbered,
    keyRows,
    ...(mermaidMatch?.[1] ? { mermaid: mermaidMatch[1].trim() } : {}),
  }
}
