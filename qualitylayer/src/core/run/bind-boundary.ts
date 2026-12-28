import type { Ctx } from "../../ctx.ts"
import { AttentionSignals } from "./bind-attention.ts"
import type { RunEvent, RunRecord } from "./contracts.ts"
import { informationalRunEvent } from "./quiet-events.ts"
import { readRun, updateRun } from "./registry.ts"

export { runAttention } from "./run-attention.ts"
export { AttentionSignals }

const EVENTS_KEPT = 64
const EVENT_BYTES = 16 * 1024

export function retainEvents(rows: RunEvent[]): RunEvent[] {
  const kept = rows.slice(-EVENTS_KEPT)
  while (kept.length > 1 && Buffer.byteLength(JSON.stringify(kept)) > EVENT_BYTES) kept.shift()
  return kept
}

/** The actual boundary event survives only known, uninterrupted lifecycle notices. */
export function inputBoundaryEvent(
  run: Pick<RunRecord, "generation" | "runEvents">,
): RunEvent | undefined {
  const rows = run.runEvents ?? []
  for (const [at, row] of [...rows.entries()].reverse()) {
    if (row.generation !== run.generation || row.interrupted) return undefined
    if (!informationalRunEvent(row, rows.slice(0, at))) return row
  }
  return undefined
}

function isAcceptedStopRow(run: RunRecord, last: RunEvent | undefined): last is RunEvent {
  if (!last?.lead || last.event !== "Stop" || last.accepted !== true) return false
  return (
    Number.isFinite(Date.parse(last.at)) &&
    Boolean(run.nativeSession) &&
    last.nativeSession === run.nativeSession
  )
}

export function acceptedStopEvent(run: RunRecord): RunEvent | undefined {
  const last = inputBoundaryEvent(run)
  if (!isAcceptedStopRow(run, last)) return undefined
  const prompt = run.lastPrompt
  const matchesPrompt =
    prompt?.generation === run.generation &&
    prompt.sequence < last.sequence &&
    (!prompt.turn || !last.turn || prompt.turn === last.turn)
  return matchesPrompt ? last : undefined
}

export function acceptedTurnBoundary(run: RunRecord): boolean {
  return acceptedStopEvent(run) !== undefined
}

export function acceptedStopSequence(run: RunRecord): number | undefined {
  return run.status === "running" ? acceptedStopEvent(run)?.sequence : undefined
}

/** A current native tool dialog, not a completed turn or a QualityLayer approval. */
export function permissionChangeBoundary(run: RunRecord): boolean {
  const last = run.runEvents?.at(-1)
  const activePermission =
    run.status === "running" && run.terminalPrompt === "permission" && Boolean(run.firstPromptAt)
  const matchesLast =
    Boolean(run.nativeSession) &&
    last?.generation === run.generation &&
    last?.nativeSession === run.nativeSession
  return activePermission && matchesLast && (last?.sequence ?? 0) > 0
}

/** Host-side reservation shares the event writer's record lock, immediately before Stop. */
export function reserveRunRestart(
  ctx: Pick<Ctx, "home">,
  id: string,
  generation: number,
  sequence: number,
  permissionSession?: string,
): void {
  updateRun(ctx.home, id, generation, (current) => {
    const matchesBoundary = permissionSession
      ? permissionChangeBoundary(current) && current.nativeSession === permissionSession
      : acceptedTurnBoundary(current)
    const boundarySeq = permissionSession
      ? current.runEvents?.at(-1)?.sequence
      : acceptedStopEvent(current)?.sequence
    if (current.status !== "running" || !matchesBoundary || boundarySeq !== sequence)
      throw new Error("The turn changed before Restart. Stop it, then choose Continue here.")
    return { status: "stopping", guardedRestart: { sequence, valid: true } }
  })
}

/** Nobody has prompted or typed into the run's current generation, as its record shows. */
export const untouchedRun = (run: RunRecord): boolean =>
  run.lastPrompt?.generation !== run.generation &&
  !(run.runEvents ?? []).some(
    (e) =>
      e.generation === run.generation &&
      (e.event === "TerminalInput" || e.event === "UserPromptSubmit"),
  )

export function reserveGuardedStop(
  ctx: Pick<Ctx, "home">,
  id: string,
  generation: number,
  sequence: number,
): void {
  updateRun(ctx.home, id, generation, (current) => {
    if (current.status !== "running" || !untouchedRun(current))
      throw new Error("The session was taken over before it was stopped")
    return { status: "stopping", guardedRestart: { sequence, valid: true } }
  })
}

function buildTerminalInputPatch(
  current: RunRecord,
  generation: number,
  interrupted: boolean,
  inputAt: number | undefined,
): Partial<RunRecord> | null {
  const caller = current.host ?? current.lead
  if (!caller) return null
  if (inputAt !== undefined) {
    const input = current.runEvents?.findLast(
      (row) => row.generation === generation && row.event === "TerminalInput",
    )
    if (!input || Date.parse(input.at) >= inputAt) return null
    return {
      runEvents: current.runEvents?.map((row) =>
        row === input ? { ...row, at: new Date(inputAt).toISOString() } : row,
      ),
    }
  }
  const last = current.runEvents?.at(-1)
  const reuseLast =
    last?.event === "TerminalInput" &&
    last.generation === generation &&
    current.terminalPrompt !== "permission" &&
    current.guardedRestart?.valid !== true
  if (reuseLast) return interrupted && current.waitSince ? { waitSince: undefined } : null
  const row: RunEvent = {
    generation,
    sequence: (current.eventSequence ?? 0) + 1,
    at: new Date().toISOString(),
    nativeSession: current.nativeSession ?? "",
    event: "TerminalInput",
    caller,
    lead: false,
  }
  return {
    runEvents: retainEvents([...(current.runEvents ?? []), row]),
    eventSequence: row.sequence,
    ...(interrupted ? { waitSince: undefined } : {}),
    ...(current.guardedRestart
      ? { guardedRestart: { ...current.guardedRestart, valid: false } }
      : {}),
  }
}

/**
 * The turn end that stood before a menu was opened in the terminal and closed again: working the menu
 * was typing, but it left the agent waiting where it was.
 */
export function boundaryBeforeMenu(run: RunRecord): Partial<RunRecord> {
  const runEvents = run.runEvents?.filter(
    (row, at, rows) =>
      row.event !== "TerminalInput" ||
      rows.slice(at).some((next) => next.event !== "TerminalInput"),
  )
  return acceptedStopEvent({ ...run, runEvents }) === undefined ? {} : { runEvents }
}

/** Interrupt is input, never proof of an accepted end of turn. */
export function invalidateRunBoundary(
  ctx: Pick<Ctx, "home">,
  id: string,
  generation: number,
  interrupted = false,
  inputAt?: number,
): void {
  const run = readRun(ctx.home, id)
  if (!run || run.generation !== generation || !run.lead) return
  updateRun(ctx.home, id, generation, (current) =>
    buildTerminalInputPatch(current, generation, interrupted, inputAt),
  )
}
