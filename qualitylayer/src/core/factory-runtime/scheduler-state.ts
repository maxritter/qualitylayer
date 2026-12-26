// What the scheduler remembers per automation between ticks: watermark, PR cursors and counters.

import type { Ctx } from "../../ctx.ts"
import type { FactoryRef, LocalAutomationRuntimeState } from "../../factory-contracts.ts"
import { projectRuntimeDir } from "../paths.ts"
import { inboundSchedulerStatePath } from "./paths.ts"

export type StoredAutomationEntry = {
  lastWatermarkUtcMs: number
  lastTickAt: number | null
  lastOutcome: LocalAutomationRuntimeState["lastOutcome"]
  noOpCountSinceLastDispatch: number
  missedTicksCoalesced: number
  expiredSlotsSkipped: number
  lastError?: string
  prHeads: Record<string, string>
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

export async function writeSchedulerEntry(
  ctx: Ctx,
  ref: FactoryRef,
  automationId: string,
  entry: StoredAutomationEntry,
): Promise<void> {
  const path = inboundSchedulerStatePath(ctx, ref.projectId)
  await ctx.fs.mkdir(projectRuntimeDir(ctx, ref.projectId))
  await ctx.fs.withLock(`${path}.lock`, async () => {
    const file = await readSchedulerState(ctx, ref.projectId)
    file.entries[entryKey(ref, automationId)] = entry
    await ctx.fs.atomicWrite(path, `${JSON.stringify(file, null, 2)}\n`)
  })
}
