// The shape of a phase eval (tests/evals/*.json), shared by the runner that
// judges real agent runs (evals.ts) and the contract test that checks every file.
import { DOCUMENT_TARGETS, type DocumentCheck } from "./eval-documents.ts"

export const RUN_KINDS = ["spec", "bugfix", "correction", "visual", "product", "handback"] as const
export type RunKind = (typeof RUN_KINDS)[number]

/** Checks over the agent's own transcript rather than the repository. */
export const TRANSCRIPT_CHECKS = ["no-plain-question"] as const

export type Check = DocumentCheck & {
  run?: RunKind
  mustMatch?: string
  mustNotMatch?: string
  command?: string[]
  git?: string[]
  exitCode?: number
  stage?: string
  reportField?: "ok" | "correctionRequested"
  equals?: boolean
  transcript?: (typeof TRANSCRIPT_CHECKS)[number]
}

const CHECK_KEYS = [
  // A check on another run than the file's: one phase can be judged on several runs.
  "run",
  "file",
  "target",
  "count",
  "section",
  "mustMatch",
  "mustNotMatch",
  "command",
  "git",
  "exitCode",
  "stage",
  "reportField",
  "equals",
  "transcript",
]

/** What is wrong with an eval file's content, in words; empty when the runner can read it. */
export function evalProblems(item: unknown): string[] {
  if (typeof item !== "object" || item === null) return ["not an object"]
  const { phase, run, about, checks } = item as Record<string, unknown>
  const problems: string[] = []
  if (typeof phase !== "string" || phase === "") problems.push("phase is not a name")
  if (!RUN_KINDS.includes(run as RunKind)) problems.push(`run "${String(run)}" is not a run kind`)
  if (typeof about !== "string" || about === "") problems.push("about is empty")
  if (!Array.isArray(checks) || checks.length === 0) return [...problems, "checks is empty"]
  for (const [index, check] of checks.entries()) {
    if (typeof check !== "object" || check === null || Array.isArray(check)) {
      problems.push(`check ${index + 1}: not an object`)
      continue
    }
    const keys = Object.keys((check ?? {}) as object)
    if (keys.length === 0) problems.push(`check ${index + 1} is empty`)
    for (const key of keys) {
      if (!CHECK_KEYS.includes(key)) problems.push(`check ${index + 1}: unknown key "${key}"`)
    }
    const row = check as Record<string, unknown>
    if (row.target !== undefined && !DOCUMENT_TARGETS.includes(row.target as never))
      problems.push(`check ${index + 1}: invalid document target`)
    if (row.section !== undefined && (typeof row.section !== "string" || row.section.trim() === ""))
      problems.push(`check ${index + 1}: invalid section`)
    for (const key of ["mustMatch", "mustNotMatch"])
      if (row[key] !== undefined && (typeof row[key] !== "string" || row[key] === ""))
        problems.push(`check ${index + 1}: invalid ${key}`)
    const sources = [
      "target",
      "file",
      "command",
      "git",
      "stage",
      "reportField",
      "transcript",
    ].filter((key) => row[key] !== undefined)
    if (sources.length !== 1)
      problems.push(`check ${index + 1}: expected exactly one evidence source`)
    if (row.section !== undefined && row.target === undefined && row.file === undefined)
      problems.push(`check ${index + 1}: section needs a document or file`)
    const countOk = (part: unknown) => Number.isSafeInteger(part) && Number(part) >= 0
    if (row.count !== undefined && (row.target === undefined || !countOk(row.count)))
      problems.push(`check ${index + 1}: count needs a document target and a nonnegative integer`)
    // A count of zero leaves no document to assert on.
    if (
      row.count === 0 &&
      ["section", "mustMatch", "mustNotMatch"].some((key) => row[key] !== undefined)
    )
      problems.push(`check ${index + 1}: absent target cannot assert content`)
    const own = (check as { run?: unknown }).run
    if (own !== undefined && !RUN_KINDS.includes(own as RunKind)) {
      problems.push(`check ${index + 1}: run "${String(own)}" is not a run kind`)
    }
    const transcript = (check as { transcript?: unknown }).transcript
    if (transcript !== undefined && !TRANSCRIPT_CHECKS.includes(transcript as never)) {
      problems.push(`check ${index + 1}: unknown transcript check "${String(transcript)}"`)
    }
  }
  return problems
}
