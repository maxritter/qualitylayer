// Markdown multipliers for `?scale=large` (scale.ts): they take a step document of the demo and
// give it longer lists, more tables rows and more sections of the kind it already has, by cloning
// what is there. Nothing is invented: every new line is a numbered copy of an existing one.

/**
 * A line of a list or a table with `k` told apart from its original: in its bold title, else before
 * its first " · " (where a finding or a check names itself), else at its end. The first words of a
 * line name it in the lists that key their rows by them, so the number goes there.
 */
export function vary(line: string, k: number): string {
  if (/\*\*(.+?)\*\*/.test(line))
    return line.replace(/\*\*(.+?)\*\*/, (_, title: string) => `**${title} (${k})**`)
  const dot = line.indexOf(" · ")
  if (dot > 0) return `${line.slice(0, dot)} (${k})${line.slice(dot)}`
  return `${line.trimEnd()} (${k})`
}

const SECTION = /\n(?=## )/

/** A document cut at its `## ` headings: what comes before the first one, then each with its title. */
export function cutSections(markdown: string): {
  head: string
  parts: { title: string; text: string }[]
} {
  const chunks = `\n${markdown}`.split(SECTION)
  const [head = "", ...rest] = chunks
  return {
    head: head.replace(/^\n/, ""),
    parts: rest.map((text) => ({ title: /^## (.*)$/m.exec(text)?.[1] ?? "", text })),
  }
}

export function joinSections(cut: ReturnType<typeof cutSections>): string {
  return [cut.head, ...cut.parts.map((part) => part.text)].join("\n").replace(/\n{3,}/g, "\n\n")
}

/** Change the text of every section whose title matches; the others stay. */
export function mapSections(
  markdown: string,
  edits: Record<string, (text: string) => string>,
): string {
  const cut = cutSections(markdown)
  for (const part of cut.parts) {
    const edit = edits[part.title]
    if (edit !== undefined) part.text = edit(part.text)
  }
  return joinSections(cut)
}

/** Clone `lines` in turn, `vary`-ing each, until `target` lines exist. */
function cloned(lines: string[], target: number, k0 = 1): string[] {
  if (lines.length === 0) return []
  const made: string[] = []
  for (let at = 0; lines.length + made.length < target; at++)
    made.push(vary(lines[at % lines.length] as string, k0 + Math.floor(at / lines.length) + 1))
  return made
}

/** The index of the last of the lines that satisfy `test`, or -1. */
const lastWhere = (lines: string[], test: (line: string) => boolean): number => {
  for (let at = lines.length - 1; at >= 0; at--) if (test(lines[at] as string)) return at
  return -1
}

/** A list of bullets (`- text`) grown to `target` bullets; a section without one stays as it is. */
export function growBullets(text: string, target: number): string {
  const lines = text.split("\n")
  const bullets = lines.filter((line) => /^- /.test(line))
  const last = lastWhere(lines, (line) => /^- /.test(line))
  if (last < 0 || bullets.length >= target) return text
  lines.splice(last + 1, 0, ...cloned(bullets, target))
  return lines.join("\n")
}

/** A numbered list (`1. text`) grown to `target` items, numbered on. */
export function growNumbered(text: string, target: number): string {
  const lines = text.split("\n")
  const items = lines.filter((line) => /^\d+\. /.test(line))
  const last = lastWhere(lines, (line) => /^\d+\. /.test(line))
  if (last < 0 || items.length >= target) return text
  const plain = items.map((line) => line.replace(/^\d+\. /, ""))
  const made = cloned(plain, target).map((line, at) => `${items.length + at + 1}. ${line}`)
  lines.splice(last + 1, 0, ...made)
  return lines.join("\n")
}
