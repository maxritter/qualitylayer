// *Try it yourself* of a task's Review document (03-verify.md): `### Try it` with one
// `#### <title>` block per step (`- Do:`, `- Run:`, `- Expect:`, `- Saw:`), `### Not verified` and
// `### Docs`. The App shows it in the Approve view, and the document is the one place that holds it.
// Pure text, so the rule and the readers share it.

import { proseLines, sectionRanges } from "../docs/rules/types.ts"

/** The text under `## Try it yourself`, without its heading; null when the document has no such section. */
export function tryItSection(markdown: string): string | null {
  const range = sectionRanges(markdown).find((r) => r.heading === "Try it yourself")
  if (range === undefined) return null
  return markdown
    .split(/\r?\n/)
    .slice(range.start, range.end - 1)
    .join("\n")
}

/**
 * *Try it yourself* in the shape `parseFinalChecks` reads (`## Try it` with `### <title>` steps,
 * `## Not verified`, `## Docs`), one heading level up.
 * Empty when the document has no such section.
 */
export function finalChecksFromReview(markdown: string): string {
  const body = tryItSection(markdown)
  if (body === null) return ""
  const prose = new Set(proseLines(body).map((l) => l.line))
  return body
    .split(/\r?\n/)
    .map((line, index) => {
      return !prose.has(index + 1)
        ? line
        : line.replace(
            /^(#{3,6})(\s)/,
            (_, hashes: string, space: string) => `${hashes.slice(1)}${space}`,
          )
    })
    .join("\n")
}
