// Refused, reused, and interrupted command recording for `runCheck`.

import type { Ctx } from "../ctx.ts"
import type { CheckProgress } from "./check-progress.ts"
import { REFUSED_CHECK } from "./check-receipts.ts"
import type { CheckedSource } from "./checks-keys.ts"
import {
  type CheckRecord,
  type CheckResult,
  type CommandRunner,
  clockTime,
  type Ran,
} from "./checks-runner.ts"

export type RunLoopState = {
  checkId: string
  name: string
  base: string
  head: string | undefined
  revision: string
  workingTree: string
  logs: string
  additionalRoot: string | undefined
  hasCandidate: boolean
  whose: "task" | "slice"
  hasOwnScope: boolean
  progress: CheckProgress
  records: CheckRecord[]
  lines: string[]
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

const reusableIn = (state: RunLoopState) =>
  state.records.filter(
    (record) =>
      record.repository === state.additionalRoot &&
      (!state.hasCandidate || record.revision === state.revision),
  )

/** The command's last run where it passed on these very inputs: it need not run again. */
export function previousPass(state: RunLoopState, command: string, now: CheckedSource) {
  const previous = reusableIn(state).findLast(
    (record) => record.scope !== "base" && record.command === command,
  )
  return isReusablePass(previous, now) ? previous : null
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
  const { display: _display, ...passed } = previous
  state.records.push({
    ...passed,
    ...{ key: now.key, inputs: now.inputs },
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
