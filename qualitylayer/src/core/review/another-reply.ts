// What a reviewer asked from the workspace answered, read as findings on the change.

import { type AnotherRun, type AskedFinding, anchorIn } from "./findings.ts"

/**
 * The reviewer's reply: one `## F<n> path:line` section per finding on a line of a changed file, and
 * what it said besides, which no line of the change can show.
 */
export function findingsIn(
  reply: string,
  files: readonly string[],
): Pick<AnotherRun, "findings" | "leftOut"> {
  const parts = reply.split(/^#{2,4}\s+\*{0,2}F(\d+)\b(.*)$/m)
  const findings: AskedFinding[] = []
  const leftOut: { what: string; why: string }[] = []
  for (let i = 1; i + 2 < parts.length; i += 3) {
    const place = (parts[i + 1] as string).trim()
    const what = (parts[i + 2] as string).trim()
    const at = anchorIn(place, files)
    if (at !== null && what !== "") findings.push({ n: Number(parts[i]), ...at, what })
    else
      leftOut.push({
        what: `${place}\n${what}`.trim(),
        why: at === null ? "It names no line of the change." : "It says nothing about the line.",
      })
  }
  const said = reply.trim()
  if (parts.length === 1 && said !== "" && !/^\W*no findings\W*$/i.test(said))
    leftOut.push({ what: said, why: "It is not written as findings." })
  return { findings, ...(leftOut.length > 0 ? { leftOut } : {}) }
}
