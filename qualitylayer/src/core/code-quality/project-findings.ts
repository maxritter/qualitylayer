// Identity and state of the findings of one scan, against the earlier report and the base revision.

import type { runQuality } from "./engine.ts"
import type { ReviewedFinding } from "./project.ts"
import type { CapturedSource } from "./project-capture.ts"
import { digest, type Stored } from "./project-config.ts"

export type Finding = Awaited<ReturnType<typeof runQuality>>["findings"][number]

function region(source: string, finding: Finding): string {
  const lines = source.split("\n")
  return lines.slice(Math.max(0, finding.line - 1), finding.endLine ?? finding.line).join("\n")
}

function classifyAgainstPrior(
  finding: { actual?: number },
  prior: { actual?: number } | undefined,
): "new" | "worsened" | "known" {
  if (!prior) return "new"
  if (finding.actual !== undefined && prior.actual !== undefined && finding.actual > prior.actual)
    return "worsened"
  return "known"
}

export const FILE_LEVEL_RULES = new Set(["qlty:file-complexity"])

function findPriorFinding(
  finding: ReviewedFinding,
  previous: Stored | null,
  baseFindings: readonly { id?: string; rule: string; path: string; actual?: number }[],
  preferBase = false,
): { actual?: number } | undefined {
  if (!preferBase) {
    const byId = previous?.report.findings.find((row) => row.id === finding.id)
    if (byId) return byId
  }
  const byBaseId = baseFindings.find((row) => row.id !== undefined && row.id === finding.id)
  if (byBaseId) return byBaseId
  if (!FILE_LEVEL_RULES.has(finding.rule)) return undefined
  if (!preferBase) {
    const byPath = previous?.report.findings.find(
      (row) => row.rule === finding.rule && row.path === finding.path,
    )
    if (byPath) return byPath
  }
  return baseFindings.find((row) => row.rule === finding.rule && row.path === finding.path)
}

export function buildReviewedFindings(
  rawFindings: Finding[],
  sources: Map<string, CapturedSource>,
  previous: Stored | null,
  meta: {
    configurationHash: string
    analyzer: string
    baseFindings?: readonly { id?: string; rule: string; path: string; actual?: number }[]
    preferBase?: boolean
  },
): ReviewedFinding[] {
  const findings = rawFindings.map((finding): ReviewedFinding => {
    const text = sources.get(finding.path)?.text
    if (text === undefined) throw new Error(`Qlty reported an uncaptured source: ${finding.path}`)
    const related = (finding.related ?? []).map((location) => ({
      path: location.path,
      sha256: sources.get(location.path)?.sha256 ?? "outside-captured-scope",
    }))
    if (related.some((location) => location.sha256 === "outside-captured-scope"))
      throw new Error("Qlty duplication refers to an uncaptured source; expand the checked scope")
    const sourceHash = digest(
      JSON.stringify({
        region: region(text, finding),
        related,
        config: meta.configurationHash,
        analyzer: meta.analyzer,
        threshold: finding.threshold,
      }),
    )
    const id = digest(`${finding.rule}\0${finding.path}\0${sourceHash}`).slice(0, 24)
    return { ...finding, id, state: "new", sourceHash }
  })
  const counts = new Map<string, number>()
  const baseFindings = meta.baseFindings ?? []
  for (const finding of findings) counts.set(finding.id, (counts.get(finding.id) ?? 0) + 1)
  // Disambiguate repeated identical regions by ordinal order in the file (sorted by position),
  // never by absolute line number, so shifting a function's start line preserves acknowledgments.
  const ordered = [...findings].sort(
    (a, b) =>
      a.path.localeCompare(b.path) ||
      a.line - b.line ||
      (a.startColumn ?? 0) - (b.startColumn ?? 0),
  )
  const ordinal = new Map<string, number>()
  for (const finding of ordered) {
    const baseId = finding.id
    if ((counts.get(baseId) ?? 0) > 1) {
      const index = ordinal.get(baseId) ?? 0
      ordinal.set(baseId, index + 1)
      finding.id = digest(`${baseId}\0${index}`).slice(0, 24)
    }
    const prior = findPriorFinding(finding, previous, baseFindings, meta.preferBase === true)
    finding.state = classifyAgainstPrior(finding, prior)
  }
  return findings
}
