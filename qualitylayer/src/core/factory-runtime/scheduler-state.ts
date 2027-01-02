// What the scheduler remembers per automation between ticks: watermark, PR cursors and counters, and for
// a background factory the round at work and what each stage last had open.

import type { Ctx } from "../../ctx.ts"
import type { FactoryRef, LocalAutomationRuntimeState } from "../../factory-contracts.ts"
import { projectRuntimeDir } from "../paths.ts"
import type { GithubEvent } from "./github-events.ts"
import { inboundSchedulerStatePath } from "./paths.ts"

/** What a stage's `work` command printed when a round last took it up, and what that round reported. */
export type StageMemory = { seen: string; report: string }

/** The process that works on something for an automation. */
export type ProcessAtWork = { pid?: number; procStart?: string | null; pidDomain?: string }

/** The round at work: its task, its folder and the process that runs it. */
export type RoundAtWork = ProcessAtWork & {
  task: string
  root: string
  /** The copy of the repository its commands run in. */
  copy?: string
}

export type StoredAutomationEntry = {
  lastWatermarkUtcMs: number
  lastTickAt: number | null
  lastOutcome: LocalAutomationRuntimeState["lastOutcome"]
  noOpCountSinceLastDispatch: number
  missedTicksCoalesced: number
  expiredSlotsSkipped: number
  lastError?: string
  prHeads: Record<string, string>
  round?: RoundAtWork
  /** Who writes its report now. */
  report?: ProcessAtWork
  stages?: Record<string, StageMemory>
  /** The task its schedule opened last. */
  opened?: string
  /** A slot that was due while that one's change was open. */
  waits?: number
  events?: EventMemory
}

/** One list of GitHub's as an automation last read it. */
export type SourceMemory = {
  /** GitHub's time of the newest entry read: the clock here never counts. */
  newest: number
  /** What was dealt with, by name (github-events.ts): a commit for each pull request, and the latest others. */
  seen: Record<string, GithubEvent["mark"]>
}

/** What tells one event from every other. */
export type EventMark = Pick<GithubEvent, "mark" | "name" | "source">

/** Which events of GitHub it dealt with. */
export type EventMemory = {
  /** The account signed in to `gh` at the person's yes, when only that one starts it. */
  login?: string
  sources: Record<string, SourceMemory>
  /** What the last look found new: switched off and on again, it still starts. */
  waiting?: EventMark[]
  /** What is being started: it counts as dealt with once a run with this key is there. */
  starting?: { key: string; events: EventMark[] }
  /** Why the last look for events failed. */
  error?: string
}

type SchedulerStateFile = {
  version: 1
  entries: Record<string, StoredAutomationEntry>
}

export function entryKey(ref: FactoryRef, automationId: string): string {
  return `${ref.checkoutId}::${ref.factoryId}::${automationId}`
}

export async function readSchedulerState(ctx: Ctx, projectId: string): Promise<SchedulerStateFile> {
  const path = inboundSchedulerStatePath(ctx, projectId)
  if (!(await ctx.fs.exists(path))) return { version: 1, entries: Object.create(null) }
  try {
    const raw = JSON.parse(await ctx.fs.readFile(path)) as Partial<SchedulerStateFile>
    const entries: Record<string, StoredAutomationEntry> = Object.create(null)
    if (raw.entries && typeof raw.entries === "object") {
      for (const [k, v] of Object.entries(raw.entries)) {
        if (v && typeof v === "object") entries[k] = v
      }
    }
    return { version: 1, entries }
  } catch {
    return { version: 1, entries: Object.create(null) }
  }
}

export const readSchedulerEntry = async (
  ctx: Ctx,
  ref: FactoryRef,
  automationId: string,
): Promise<StoredAutomationEntry | undefined> =>
  (await readSchedulerState(ctx, ref.projectId)).entries[entryKey(ref, automationId)]

export const neverTicked = (now: number): StoredAutomationEntry => ({
  lastWatermarkUtcMs: now,
  lastTickAt: null,
  lastOutcome: "idle",
  noOpCountSinceLastDispatch: 0,
  missedTicksCoalesced: 0,
  expiredSlotsSkipped: 0,
  prHeads: Object.create(null) as Record<string, string>,
})

/** Changes an entry as it stands now: a tick and the round it started write the same one. */
export async function changeSchedulerEntry(
  ctx: Ctx,
  ref: FactoryRef,
  automationId: string,
  change: (kept: StoredAutomationEntry) => StoredAutomationEntry,
): Promise<void> {
  const path = inboundSchedulerStatePath(ctx, ref.projectId)
  await ctx.fs.mkdir(projectRuntimeDir(ctx, ref.projectId))
  await ctx.fs.withLock(`${path}.lock`, async () => {
    const file = await readSchedulerState(ctx, ref.projectId)
    const key = entryKey(ref, automationId)
    file.entries[key] = change(file.entries[key] ?? neverTicked(ctx.clock.now()))
    await ctx.fs.atomicWrite(path, `${JSON.stringify(file, null, 2)}\n`)
  })
}

/** What a tick found; what its round, its report and the events write meanwhile stays as it is. */
export const writeSchedulerEntry = (
  ctx: Ctx,
  ref: FactoryRef,
  automationId: string,
  entry: StoredAutomationEntry,
): Promise<void> =>
  changeSchedulerEntry(ctx, ref, automationId, ({ round, report, stages, opened, events }) => ({
    ...entry,
    round,
    report,
    stages,
    opened,
    events,
  }))
