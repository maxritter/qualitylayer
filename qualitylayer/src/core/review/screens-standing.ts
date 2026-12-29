// Standing proof and cited verification evidence across acceptance runs.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { lastIteration, readBuildRecord } from "../docs/build-log.ts"
import { evidenceIn } from "../docs/cited-paths.ts"
import { ownValue } from "../own-value.ts"
import { type CarriedStep, recheckOf, roundAssignment } from "../recheck.ts"
import type { Task } from "../task/store.ts"
import { readVerdicts, type VerdictEntry } from "../verdicts.ts"
import {
  type AcceptanceRow,
  type EvidenceKind,
  type EvidenceMode,
  type EvidenceRow,
  type EvidenceRun,
  isEvidenceMode,
  isRunId,
  type VerificationRun,
} from "./screen-evidence.ts"
import { evidenceByRun } from "./screens-store.ts"

export type StandingProof = {
  verdict: string
  evidence: AcceptanceRow["evidence"]
  run?: string
  mode?: EvidenceMode
}

export const outputKind = (file: string): EvidenceKind =>
  /\.(png|jpe?g|webp|gif)$/i.test(file) ? "picture" : "output"

const CITE_LABELS: Record<string, (subject: string) => string> = {
  dod: (s) => `Task ${s}`,
  done: (s) => `Done means ${s}`,
  scenario: (s) => `Scenario ${s}`,
  acceptance: (s) => `Acceptance ${s}`,
  check: () => "Project check",
}

const citeWords = (kind: string, subject: string): string =>
  ownValue(CITE_LABELS, kind)?.(subject) ?? (subject === "" ? "Review" : subject)

function recordedSource(
  step: CarriedStep,
  entry: VerdictEntry | undefined,
  byFile: ReadonlyMap<string, EvidenceRow>,
): { run: string | undefined; mode: EvidenceMode | undefined } {
  if (
    entry?.verdict !== "pass" ||
    entry.evidence === undefined ||
    !step.evidence.includes(entry.evidence)
  )
    return { run: undefined, mode: undefined }
  const primary = byFile.get(entry.evidence)
  return {
    run: primary?.run ?? (isRunId(entry.run) ? entry.run : undefined),
    mode: primary?.mode ?? (isEvidenceMode(entry.mode) ? entry.mode : undefined),
  }
}

function inheritedProof(
  step: CarriedStep,
  entry: VerdictEntry | undefined,
  byFile: ReadonlyMap<string, EvidenceRow>,
): StandingProof {
  const cited = step.evidence.flatMap((file) => {
    const row = byFile.get(file)
    return row === undefined ? [] : [row]
  })
  const recorded = recordedSource(step, entry, byFile)
  const run =
    recorded.run ?? (new Set(cited.map((row) => row.run)).size === 1 ? cited[0]?.run : undefined)
  const mode =
    recorded.mode ?? (new Set(cited.map((row) => row.mode)).size === 1 ? cited[0]?.mode : undefined)
  return {
    verdict: step.verdict.toLowerCase(),
    evidence: step.evidence.map((file) => ({
      file,
      kind: byFile.get(file)?.kind ?? outputKind(file),
    })),
    ...(run === undefined ? {} : { run }),
    ...(mode === undefined ? {} : { mode }),
  }
}

/** Only the current round's authorized carry supplies an older step's proof. */
export async function standingProof(
  ctx: Ctx,
  task: Task,
  runs: EvidenceRun[],
  record: Awaited<ReturnType<typeof readBuildRecord>>,
): Promise<{ carried: Map<string, StandingProof>; current: Map<string, VerdictEntry> | null }> {
  const carried = new Map<string, StandingProof>()
  const latest = lastIteration(record)
  const assignment = await roundAssignment(ctx, task.runtimeDir, latest?.assignment)
  if (latest === null || assignment === null) return { carried, current: null }
  const current = new Map(
    [...(await readVerdicts(ctx, task, assignment.id))]
      .filter(([id]) => id.toLowerCase().startsWith("acceptance:"))
      .map(([id, entry]) => [id.slice("acceptance:".length).toUpperCase(), entry] as const),
  )
  const recheck = await recheckOf(ctx, task.runtimeDir, assignment, record.verification, (file) =>
    ctx.fs.exists(join(task.dir, file)),
  )
  const own = new Set(
    latest.verdicts.filter((v) => v.kind === "acceptance").map((v) => v.subject.toUpperCase()),
  )
  const byFile = new Map(
    runs.flatMap((run) =>
      run.records.flatMap((row) => (row.file === null ? [] : [[row.file, row] as const])),
    ),
  )
  const originals = new Map<string, Map<string, VerdictEntry>>()
  for (const [id, step] of recheck?.carried ?? []) {
    if (own.has(id) || current.has(id)) continue
    const origin = record.verification.find((round) => round.n === step.iteration)?.assignment
    if (origin !== undefined && !originals.has(origin))
      originals.set(origin, await readVerdicts(ctx, task, origin))
    const entry = origin === undefined ? undefined : originals.get(origin)?.get(`acceptance:${id}`)
    carried.set(id, inheritedProof(step, entry, byFile))
  }
  return { carried, current }
}

/**
 * The pictures and outputs that show a point or that the verdicts cite, by run, the latest run first:
 * what the Verify viewer steps through. Any other file is not listed, nor a run with none of them.
 */
export async function citedEvidence(ctx: Ctx, task: Task): Promise<VerificationRun[]> {
  const runs = await evidenceByRun(ctx, task)
  if (runs.length === 0) return []
  const record = await readBuildRecord(ctx, task)
  const verdicts = lastIteration(record)?.verdicts ?? []
  const standing = await standingProof(ctx, task, runs, record)
  const cites = new Map<string, string[]>()
  for (const verdict of verdicts) {
    const what = citeWords(verdict.kind, verdict.subject)
    for (const file of evidenceIn(verdict.text))
      cites.set(file, [...new Set([...(cites.get(file) ?? []), what])])
  }
  for (const [step, proof] of standing.carried) {
    for (const { file } of proof.evidence)
      cites.set(file, [...new Set([...(cites.get(file) ?? []), citeWords("acceptance", step)])])
  }
  for (const { file, point } of runs.flatMap(({ records }) => records)) {
    if (file === null || point === undefined) continue
    cites.set(file, [...new Set([...(cites.get(file) ?? []), citeWords("done", String(point))])])
  }
  return runs.flatMap((run) => {
    const files = run.records
      .filter((row) => row.file !== null && cites.has(row.file))
      .map((row) => ({
        file: row.file as string,
        kind: row.kind,
        ...(row.step === undefined ? {} : { step: row.step }),
        cites: cites.get(row.file as string)?.join(", ") ?? "",
        at: row.at,
      }))
    return files.length === 0
      ? []
      : [{ run: run.run, mode: run.mode, at: run.at, passed: run.passed, files }]
  })
}
