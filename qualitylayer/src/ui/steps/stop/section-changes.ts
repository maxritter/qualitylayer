// The lines of a document that are new or changed since an earlier version of it, by section.

export type SectionDiff = { section: string; added: string[] }

const normalize = (line: string) => line.replace(/\s+/g, " ").trim()

const IGNORED_LINE = /^(?:#+\s|<!--|---+$|```)/

function cleanDiffLine(line: string): string {
  const withoutLead = line.replace(/^(?:[-*]\s+|>\s+)/, "").trim()
  if (!withoutLead.includes("|")) return withoutLead
  const cells = withoutLead.split("|").map((part) => part.trim())
  const inner =
    cells.length > 1 && withoutLead.startsWith("|") && withoutLead.endsWith("|")
      ? cells.slice(1, -1)
      : cells
  return inner.filter(Boolean).join(" · ")
}

/** Group lines added or changed in `current` since `previous` under their markdown `## ` section. */
export function sectionChangesSince(previous: string, current: string): SectionDiff[] {
  const before = new Set(
    previous
      .split(/\r?\n/)
      .map(normalize)
      .filter((line) => line.length >= 4 && !IGNORED_LINE.test(line)),
  )
  const grouped = new Map<string, string[]>()
  let section = "Plan"
  for (const raw of current.split(/\r?\n/)) {
    const line = normalize(raw)
    if (/^##\s+/.test(line)) {
      section = line.replace(/^##\s+/, "").trim()
      continue
    }
    if (line.length < 4 || IGNORED_LINE.test(line)) continue
    if (!before.has(line)) {
      const cleaned = cleanDiffLine(line)
      if (cleaned.length >= 4) grouped.set(section, [...(grouped.get(section) ?? []), cleaned])
    }
  }
  return [...grouped].map(([name, added]) => ({ section: name, added }))
}
