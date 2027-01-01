// Refused, reused, and interrupted command recording for `runCheck`.

import type { Ctx } from "../ctx.ts"
import type { CheckProgress } from "./check-progress.ts"
import { REFUSED_CHECK } from "./check-receipts.ts"
import type { CheckedSource } from "./checks-keys.ts"
import type { CheckRecord, CheckResult, CommandRunner, Ran } from "./checks-runner.ts"
import { clockTime } from "./clock-time.ts"

export type RunLoopState = {
  checkId: string
  name: string
  base: string
  head: string | undefined
  revision: string
  workingTree: string
  logs: string
  progress: CheckProgress
  records: CheckRecord[]
  lines: string[]
  /** What lies in the checkout and is not in the change. */
  beside: string[]
  isolatedFiles: Set<string>
  strayFiles: Set<string>
  isolatedCommands: string[]
  unsettledCommands: Set<string>
  rerunNotes: string[]
  failed: string[]
  changedWhileRunning: boolean
  running: { log: string; ran?: Ran } | null
  finish: (result: CheckResult) => void
  keysOf: (command: string) => Promise<CheckedSource | null>
  /** Writes the results so far to disk. */
  save: () => Promise<void>
  judge: CommandRunner
}

export function recordRefusedCommand(ctx: Ctx, state: RunLoopState, command: string): void {
  state.finish({ command, ran: false, exit: null, secs: 0, log: null, passed: false })
  state.lines.push(`- ${state.name} · ${state.workingTree} · \`${command}\` · ${REFUSED_CHECK}`)
  state.records.push({
    check: state.checkId,
    ...(state.head !== undefined ? { head: state.head } : {}),
    scope: state.name,
    command,
    exit: null,
    revision: state.revision,
    at: ctx.clock.now(),
    ran: false,
  })
}

/** The same inputs; or every file of the checkout the same, also in another folder, with the same tools. */
function sameSource(record: CheckRecord, now: CheckedSource): boolean {
  if (record.key === now.key) return true
  return now.content !== null && record.content === now.content && record.tools === now.tools
}

function isReusablePass(
  record: CheckRecord | undefined,
  now: CheckedSource,
): record is CheckRecord {
  if (record === undefined || !sameSource(record, now)) return false
  return record.ran && record.exit === 0 && !record.notRun && !record.timedOut
}

function isOriginalPass(record: CheckRecord, command: string, now: CheckedSource): boolean {
  if (record.command !== command || record.reused || !sameSource(record, now)) return false
  return record.ran && record.exit === 0 && !record.notRun
}

/** Until version 17: a slice of 16.0 could also check a second repository, whose results prove nothing here. */
const reusableIn = (state: RunLoopState) =>
  state.records.filter((record) => record.repository === undefined)

/**
 * It ran beside the same files that are not in the change, or on a checkout that is the same whole. A clean
 * copy held no file of another session, so none of them takes its pass back.
 */
const besideTheSame = (record: CheckRecord, now: CheckedSource, beside: string[]): boolean =>
  (now.content !== null && record.content === now.content) ||
  ((record.leftOut !== undefined || record.foreign === now.foreign) &&
    (record.beside ?? []).join("\n") === beside.join("\n"))

/** The command's last run where it passed on these very inputs: it need not run again. */
export function previousPass(state: RunLoopState, command: string, now: CheckedSource) {
  const previous = reusableIn(state).findLast(
    (record) => record.scope !== "base" && record.command === command,
  )
  return isReusablePass(previous, now) && besideTheSame(previous, now, state.beside)
    ? previous
    : null
}

export function tryReusePrevious(
  ctx: Ctx,
  state: RunLoopState,
  command: string,
  now: CheckedSource | null,
): boolean {
  const previous = now === null ? null : previousPass(state, command, now)
  if (now === null || previous === null) return false
  state.finish({
    command,
    ran: true,
    exit: 0,
    secs: 0,
    log: previous.log ?? null,
    passed: true,
    reused: true,
  })
  const passedAt =
    reusableIn(state).findLast((r) => isOriginalPass(r, command, now))?.at ?? previous.at
  state.lines.push(
    `- ${state.name} · ${state.workingTree} · \`${command}\` · reused: nothing changed since it passed at ${clockTime(passedAt)}`,
  )
  const { display: _display, beside: _beside, ...passed } = previous
  state.records.push({
    ...passed,
    ...{ key: now.key, inputs: now.inputs, foreign: now.foreign },
    ...(state.beside.length > 0 ? { beside: state.beside } : {}),
    ...(state.head !== undefined ? { head: state.head } : {}),
    scope: state.name,
    revision: state.revision,
    at: ctx.clock.now(),
    ms: 0,
    reused: true,
    check: state.checkId,
  })
  state.progress.reused = true
  return true
}

export function recordInterruptedCommand(
  ctx: Ctx,
  state: RunLoopState,
  results: CheckResult[],
  error: unknown,
): void {
  const why = error instanceof Error ? error.message : String(error)
  const ended = state.running?.ran
  const notRun =
    ended === undefined
      ? `stopped before its result (${why})`
      : `its record could not be completed (${why})`
  const exit = ended === undefined || ended.timedOut ? null : ended.exit
  results.push({
    command: state.progress.command,
    ran: true,
    exit,
    secs: ended === undefined ? 0 : Math.round(ended.ms / 100) / 10,
    log: state.running?.log ?? null,
    passed: false,
    notRun,
  })
  state.records.push({
    scope: state.name,
    command: state.progress.command,
    revision: state.revision,
    at: ctx.clock.now(),
    ran: true,
    exit,
    ...(ended !== undefined ? { ms: ended.ms } : {}),
    ...(state.running !== null ? { log: state.running.log } : {}),
    notRun,
    check: state.checkId,
  })
  state.progress.notRun = notRun
  state.lines.push(
    `- ${state.name} · ${state.workingTree} · \`${state.progress.command}\` · failed: ${notRun}`,
  )
}
