// What the counted Verify round says of each acceptance step: its written lines, the judge's receipts,
// the proof that carries over, and what the person confirmed.

import type { Ctx } from "../../ctx.ts"
import { readAttestations } from "../attestations.ts"
import type { ProofStep } from "../docs/acceptance.ts"
import { type BuildLog, lastIteration, type Verdict } from "../docs/build-log.ts"
import { evidenceIn } from "../docs/cited-paths.ts"
import type { Task } from "../task/store.ts"
import { acceptanceVerdicts, type VerdictEntry } from "../verdicts.ts"
import type { EvidenceRun } from "./screen-evidence.ts"
import { type StandingProof, standingProof } from "./screens-standing.ts"

export type RoundVerdict = Pick<VerdictEntry, "verdict" | "evidence" | "run" | "mode">

/** What the counted round says of each step, and whether the person confirmed one only they can judge. */
export type RoundProof = {
  /** The round itself failed: a run that passed before it says nothing of its steps. */
  failed: boolean
  verdicts: ReadonlyMap<string, RoundVerdict>
  carried: ReadonlyMap<string, StandingProof>
  confirmed: ReadonlySet<number>
}

/** Who passed a step; null while it is open, undefined where the round says nothing of it. */
export function passedBy(
  step: ProofStep,
  round: RoundProof,
): "review" | "person" | null | undefined {
  const verdict = round.carried.get(step.id)?.verdict ?? round.verdicts.get(step.id)?.verdict
  if (verdict === undefined) return undefined
  const word = verdict.toLowerCase()
  if (word === "pass") return "review"
  return word === "user" && step.points.some((n) => round.confirmed.has(n)) ? "person" : null
}

/** The Done means points the person confirmed themselves. */
async function confirmedPoints(ctx: Ctx, task: Task): Promise<Set<number>> {
  const points = (await readAttestations(ctx, task)).map(
    ({ item }) => /^done:(\d+)$/.exec(item)?.[1],
  )
  return new Set(points.filter((point) => point !== undefined).map(Number))
}

/** A written round's step lines, each with what the judge's receipt of the same verdict adds. */
function writtenVerdicts(
  lines: readonly Verdict[],
  receipts: ReadonlyMap<string, VerdictEntry>,
): RoundProof["verdicts"] {
  const verdicts = new Map<string, RoundVerdict>()
  for (const line of lines) {
    if (line.kind !== "acceptance") continue
    const id = line.subject.toUpperCase()
    const verdict = line.verdict.toLowerCase() as VerdictEntry["verdict"]
    const receipt = receipts.get(id)
    const same = receipt?.verdict === verdict ? receipt : undefined
    const evidence = same?.evidence ?? evidenceIn(line.text)[0]
    verdicts.set(id, { ...same, verdict, ...(evidence === undefined ? {} : { evidence }) })
  }
  return verdicts
}

/**
 * The counted round as its written lines say it, the same lines the points are read from. A judge's
 * own receipt of a line that says the same adds the evidence, the run and how it happened.
 */
export async function roundProof(
  ctx: Ctx,
  task: Task,
  runs: EvidenceRun[],
  record: BuildLog,
): Promise<RoundProof> {
  const standing = await standingProof(ctx, task, runs, record)
  const receipts = new Map<string, VerdictEntry>()
  for (const [id, entry] of await acceptanceVerdicts(ctx, task))
    receipts.set(id.toUpperCase(), entry)
  for (const [id, entry] of standing.current ?? []) receipts.set(id.toUpperCase(), entry)
  const last = lastIteration(record)
  return {
    failed: last?.result === "fail",
    verdicts: last === null ? receipts : writtenVerdicts(last.verdicts, receipts),
    carried: standing.carried,
    confirmed: await confirmedPoints(ctx, task),
  }
}
