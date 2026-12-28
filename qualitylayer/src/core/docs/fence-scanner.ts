export type Fence = {
  kind: "mermaid" | "artifact" | "wireframe" | "panel" | "code"
  lang: string
  body: string
  line: number
  endLine: number
}

function fenceDelimiter(raw: string): (string | undefined)[] | null {
  const prefix = raw.match(/^[ \t]*(`{3,}|~{3,})/)
  const tail = prefix === null ? null : raw.slice(prefix[0].length).match(/^(.*)$/)
  return prefix !== null && tail !== null ? [prefix[0] + tail[0], prefix[1], tail[1]] : null
}

export function extractFences(markdown: string): Fence[] {
  const fences: Fence[] = []
  const lines = markdown.split(/\r?\n/)
  let open: { marker: string; lang: string; line: number; body: string[] } | null = null
  const finish = (endLine: number) => {
    if (open === null) return
    const lang = open.lang
    const kind =
      lang === "mermaid" || lang === "artifact" || lang === "wireframe" || lang === "panel"
        ? lang
        : "code"
    fences.push({ kind, lang, body: open.body.join("\n"), line: open.line, endLine })
    open = null
  }
  for (const [index, raw] of lines.entries()) {
    const match = fenceDelimiter(raw)
    if (open === null) {
      if (match !== null && !(match[1]?.startsWith("`") && match[2]?.includes("`"))) {
        open = {
          marker: match[1] ?? "```",
          lang: (match[2]?.trim().split(/\s+/)[0] ?? "").toLowerCase(),
          line: index + 1,
          body: [],
        }
      }
    } else if (
      match !== null &&
      match[1]?.[0] === open.marker[0] &&
      (match[1]?.length ?? 0) >= open.marker.length &&
      /^[ \t]*$/.test(match[2] ?? "")
    )
      finish(index + 1)
    else open.body.push(raw)
  }
  finish(lines.length)
  return fences
}

/** The numbers of all lines that stand in a fence, its own two included; the first line is 1. */
export function fencedLines(markdown: string): ReadonlySet<number> {
  const inside = new Set<number>()
  for (const { line, endLine } of extractFences(markdown))
    for (let at = line; at <= endLine; at++) inside.add(at)
  return inside
}
