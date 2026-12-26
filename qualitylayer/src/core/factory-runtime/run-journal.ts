// The two append-only files beside a pin: the execution journal and the reducer's outbox.

import type { Ctx } from "../../ctx.ts"
import { factoryJournalPath, factoryOutboxPath } from "./paths.ts"

export type FactoryJournalEntry = {
  seq: number
  ts: number
  runId: string
  revision: number
  inputId: string
  event: string
  stageId?: string | null
  attemptId?: string | null
  detail?: Record<string, unknown>
}

export type FactoryOutboxIntent = {
  id: string
  ts: number
  runId: string
  revision: number
  kind:
    | "enter-stage"
    | "run-suite"
    | "run-reviews"
    | "await-human"
    | "blocked-recovery"
    | "completed"
    | "failed"
    | "cancelled"
  stageId?: string | null
  attemptId?: string | null
  workerId?: string | null
  payload?: Record<string, unknown>
}

/** The valid entries of an ndjson file; none when it does not exist. */
async function readJsonLines<T>(ctx: Ctx, path: string): Promise<T[]> {
  if (!(await ctx.fs.exists(path))) return []
  const raw = await ctx.fs.readFile(path)
  const entries: T[] = []
  for (const line of raw.split("\n")) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      entries.push(JSON.parse(trimmed) as T)
    } catch {
      // Ignore a trailing torn line from a mid-write crash; earlier lines stand.
    }
  }
  return entries
}

/** Append one immutable journal line to `factory-journal.ndjson`. */
export async function appendFactoryJournal(
  ctx: Ctx,
  runDir: string,
  entry: FactoryJournalEntry,
): Promise<void> {
  await ctx.fs.mkdir(runDir)
  await ctx.fs.append(factoryJournalPath(runDir), `${JSON.stringify(entry)}\n`)
}

/** Read all valid execution journal entries for a run directory. */
export function readFactoryJournal(ctx: Ctx, runDir: string): Promise<FactoryJournalEntry[]> {
  return readJsonLines(ctx, factoryJournalPath(runDir))
}

/** Append an outbox intent written by the reducer to be executed outside the lock. */
export async function appendFactoryOutbox(
  ctx: Ctx,
  runDir: string,
  intent: FactoryOutboxIntent,
): Promise<void> {
  await ctx.fs.mkdir(runDir)
  await ctx.fs.append(factoryOutboxPath(runDir), `${JSON.stringify(intent)}\n`)
}

/** Read pending/recorded outbox intents for a run directory. */
export function readFactoryOutbox(ctx: Ctx, runDir: string): Promise<FactoryOutboxIntent[]> {
  return readJsonLines(ctx, factoryOutboxPath(runDir))
}
