// Projecting acceptance test steps with their recorded or judged evidence.

import type { Ctx } from "../../ctx.ts"
import { proofOf } from "../acceptance.ts"
import type { ProofList, ProofStep } from "../docs/acceptance.ts"
import { type BuildLog, readBuildRecord } from "../docs/build-log.ts"
import { insteadWords } from "../docs/proof-kind.ts"
import { buildRevision } from "../gate/revision.ts"
import { provenOtherwise } from "../proof-words.ts"
import { movedSinceChecks, type ProofByChecks, proofByChecks } from "../step-proof.ts"
import type { Task } from "../task/store.ts"
import { passedBy, type RoundProof, type RoundVerdict, roundProof } from "./acceptance-round.ts"
import { projectAcceptance, recordedFiles, type StepProjection } from "./acceptance-rows.ts"
import type { AcceptanceAsRun, AcceptanceRow, EvidenceRun } from "./screen-evidence.ts"
import { outputKind } from "./screens-standing.ts"
import { evidenceByRun } from "./screens-store.ts"

function recordedAcceptance(list: ProofList, run: EvidenceRun, round: RoundProof | null) {
  const resolved = list.steps.map((step): StepProjection => {
    const proof = round?.carried.get(step.id)
    if (proof !== undefined) return { step, ...proof }
    const byPerson = round !== null && passedBy(step, round) === "person"
    return {
      step,
      evidence: recordedFiles(run, step),
      mode: run.records.find((row) => row.step === step.id)?.mode,
      ...(byPerson ? { by: "person" as const } : {}),
    }
  })
  return projectAcceptance(list, resolved)
}

/** Whether a verdict can speak of this run: it names no other one. */
const ofRun = (entry: RoundVerdict | undefined, run: EvidenceRun | undefined): boolean =>
  entry?.run === undefined || entry.run === run?.run

/** What a step of the counted round shows: its carried proof, the run's records, or the file it cites. */
function evidenceOf(
  step: ProofStep,
  round: RoundProof,
  run: EvidenceRun | undefined,
): AcceptanceRow["evidence"] {
  const carried = round.carried.get(step.id)
  if (carried !== undefined) return carried.evidence
  const entry = round.verdicts.get(step.id)
  const recorded = ofRun(entry, run) ? recordedFiles(run, step) : []
  const cited = entry?.evidence
  if (recorded.length > 0 || cited === undefined) return recorded
  return [{ file: cited, kind: outputKind(cited) }]
}

/**
 * The steps as the counted round passed them; null when it passed none. A step left for the person
 * keeps what the passing run recorded, so they judge it with its pictures in view.
 */
function judgedAcceptance(
  list: ProofList,
  round: RoundProof,
  run: EvidenceRun | undefined,
): AcceptanceAsRun | null {
  const resolved = list.steps.map((step) => {
    const inherited = round.carried.get(step.id)
    const entry = round.verdicts.get(step.id)
    const by = passedBy(step, round) ?? undefined
    const proof = inherited ?? entry
    // One nobody judged shows what the run recorded for it, without a pass.
    const shows = passedBy(step, round) !== null || entry?.verdict === "user"
    return { step, by, evidence: shows ? evidenceOf(step, round, run) : [], proof, inherited }
  })
  if (resolved.every(({ by }) => by === undefined)) return null
  const all = resolved.every(({ by }) => by !== undefined)
  return {
    run: (all && resolved.find(({ proof }) => proof?.run !== undefined)?.proof?.run) || null,
    mode: (all && resolved.find(({ proof }) => proof?.mode !== undefined)?.proof?.mode) || null,
    ...(all ? { judged: true as const } : {}),
    ...projectAcceptance(
      list,
      resolved.map(({ step, by, evidence, proof, inherited }) => ({
        step,
        evidence,
        by,
        mode: proof?.mode,
        run: inherited?.run,
      })),
    ),
  }
}

/** The pictures recorded for a step on the code as it stands, the newest run's first. */
async function picturesNow(ctx: Ctx, task: Task, runs: readonly EvidenceRun[]) {
  const pictures = runs.flatMap((run) => run.records.filter((row) => row.kind === "picture"))
  if (pictures.length === 0) return () => []
  const revision = await buildRevision(ctx, task).catch(() => null)
  const now = pictures.filter((row) => revision !== null && row.buildRevision === revision)
  return (step: ProofStep): AcceptanceRow["evidence"] => {
    const run = now.find((row) => row.step === step.id)?.run
    return now.flatMap((row) =>
      row.step === step.id && row.run === run && row.file !== null
        ? [{ file: row.file, kind: row.kind }]
        : [],
    )
  }
}

/**
 * The steps of a change no fresh reviewer was due for, each with the green check that proves it and
 * the pictures the build took of this same code.
 */
function checkedAcceptance(
  proof: ProofByChecks,
  picturesOf: (step: ProofStep) => AcceptanceRow["evidence"],
): AcceptanceAsRun {
  const resolved = proof.list.steps.map((step): StepProjection => {
    const check = proof.checks.get(step.id)
    return check === undefined
      ? { step, evidence: [] }
      : { step, evidence: [...picturesOf(step), { file: check.log, kind: "output" }], check }
  })
  return { run: null, mode: null, unjudged: proof.why, ...projectAcceptance(proof.list, resolved) }
}

/** The steps while no run passed and no reviewer ruled. */
async function openAcceptance(
  ctx: Ctx,
  task: Task,
  list: ProofList,
  run: EvidenceRun | undefined,
): Promise<AcceptanceAsRun> {
  return {
    run: null,
    mode: null,
    ...((await movedSinceChecks(ctx, task)) ? { moved: true as const } : {}),
    ...projectAcceptance(
      list,
      list.steps.map((step) => ({ step, evidence: recordedFiles(run, step) })),
    ),
  }
}

/** The steps by what proves them now: the recorded checks, the run that passed, the counted round, or nothing yet. */
async function standingAcceptance(
  ctx: Ctx,
  task: Task,
  {
    list,
    round,
    passed,
    runs,
  }: { list: ProofList; round: RoundProof; passed: EvidenceRun | undefined; runs: EvidenceRun[] },
): Promise<AcceptanceAsRun> {
  const byChecks = await proofByChecks(ctx, task)
  if (byChecks !== null) return checkedAcceptance(byChecks, await picturesNow(ctx, task, runs))
  // A run proves the steps it was judged on: one nobody judged, or the round left open, stays open.
  const covered = list.steps.every(
    (step) =>
      passedBy(step, round) &&
      (round.carried.has(step.id) || ofRun(round.verdicts.get(step.id), passed)),
  )
  if (passed !== undefined && covered)
    return { run: passed.run, mode: passed.mode, ...recordedAcceptance(list, passed, round) }
  const shown = round.failed ? undefined : passed
  return judgedAcceptance(list, round, shown) ?? (await openAcceptance(ctx, task, list, shown))
}

/**
 * Each point proven another way than the Plan said, with the reason its newest verdict or the build's
 * note gives; a later round that rechecks other steps leaves the reason in an earlier one.
 */
function withReasons(acceptance: AcceptanceAsRun, record: BuildLog): AcceptanceAsRun {
  const said = [
    ...record.verification
      .toReversed()
      .flatMap((round) => round.verdicts)
      .map((v) => ({ about: v.subject, text: v.text })),
    ...record.deviations.split("\n").map((note) => ({ about: note, text: note })),
  ]
  const reasonOf = (steps: readonly AcceptanceRow[]) =>
    said
      .filter(({ about }) => steps.some((step) => new RegExp(`\\b${step.id}\\b`, "i").test(about)))
      .flatMap(({ text }) => insteadWords(text) ?? [])[0]
  const points = acceptance.points?.map((point) => {
    if (provenOtherwise(acceptance, point) === null) return point
    const instead = reasonOf(point.steps)
    return instead === undefined ? point : { ...point, instead }
  })
  return { ...acceptance, ...(points === undefined ? {} : { points }) }
}

/**
 * The Plan's acceptance test as it ran: each step as the Plan wrote it, with the pictures and
 * outputs the run that passed recorded for it, and how that run happened. With no run that passed,
 * the counted round's own passes stand, or the recorded checks where no fresh reviewer was due;
 * else the steps stand without evidence and the run and mode are null.
 */
export async function acceptanceAsRun(ctx: Ctx, task: Task): Promise<AcceptanceAsRun> {
  const list = await proofOf(ctx, task)
  const runs = await evidenceByRun(ctx, task)
  const record = await readBuildRecord(ctx, task)
  const round = await roundProof(ctx, task, runs, record)
  const passed = runs.find((run) => run.passed)
  const baseline =
    task.type === "bugfix"
      ? runs.findLast((run) => run !== passed && run.records.some((row) => row.step !== undefined))
      : undefined
  const standing = await standingAcceptance(ctx, task, { list, round, passed, runs })
  const shown = withReasons(standing, record)
  if (baseline === undefined) return shown
  const { steps } = recordedAcceptance(list, baseline, null)
  return { ...shown, before: { run: baseline.run, mode: baseline.mode, steps } }
}
