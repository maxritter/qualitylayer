import { basename } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { NativeAgent } from "../agents/ids.ts"
import type { FlowStepId } from "../flow.ts"
import type { Task } from "../task/store.ts"
import { indexedTranscript, type LedgerCall } from "./ledger.ts"
import type { piSessions } from "./native.ts"
import { readsRecordCost, recordCalls, sessionRecordPath } from "./session-calls.ts"
import { helperRowOf } from "./task-cost-assemble.ts"
import { buildPendingLedgerCall, type HelperRow } from "./task-cost-buckets.ts"
import { claudeFiles, describedAs } from "./task-cost-discovery.ts"
import { firstAt, ownedBy, type SessionNote, timelineOf } from "./task-cost-notes.ts"
import type { Brief, Call } from "./transcripts.ts"

export { collectNativeNote } from "./task-cost-collect-native.ts"

export type ParsedRollout = {
  id: string | null
  parent: string | null
  cwd: string | null
  prompt: string | null
  calls: Call[]
  brief: Brief
}

export type CostCollector = {
  ctx: Ctx
  task: Task
  home: string
  codexHome: string
  notes: SessionNote[]
  claims: Set<SessionNote>
  knownSessions: Set<string>
  seen: Set<string>
  countedCodex: Set<string>
  countedNative: Set<string>
  native: Map<NativeAgent, Awaited<ReturnType<typeof piSessions>>>
  rollouts: ParsedRollout[] | null
  helpers: Map<string, HelperRow>
  pending: LedgerCall[]
  missing: number
  ours: (cwd: string | null) => Promise<boolean>
  stepAt: (at: number | null) => FlowStepId
  record: (agent: NativeAgent, session: string, call: Call, helper: HelperRow | null) => void
  rowOf: (
    sub: { prompt: string | null; brief: Brief },
    fallback: string,
    description: string | null,
  ) => HelperRow
}

export function createCollector(input: {
  ctx: Ctx
  task: Task
  home: string
  codexHome: string
  notes: SessionNote[]
  claims: Set<SessionNote>
  knownSessions: Set<string>
  ours: (cwd: string | null) => Promise<boolean>
  stepAt: (at: number | null) => FlowStepId
}): CostCollector {
  const helpers = new Map<string, HelperRow>()
  const pending: LedgerCall[] = []
  return {
    ...input,
    seen: new Set(),
    countedCodex: new Set(),
    countedNative: new Set(),
    native: new Map(),
    rollouts: null,
    helpers,
    pending,
    missing: 0,
    record(agent, session, call, helper) {
      pending.push(
        buildPendingLedgerCall({
          task: input.task,
          agent,
          session,
          call,
          helper,
          sequence: pending.length,
        }),
      )
    },
    rowOf(sub, fallback, description) {
      return helperRowOf(helpers, sub, fallback, description)
    },
  }
}

async function collectClaudeSubagent(
  collector: CostCollector,
  file: string,
  owns: (at: number | null) => boolean,
): Promise<void> {
  const parsedSub = await indexedTranscript(collector.ctx, file, "claude-code")
  const subCalls = parsedSub.calls.filter((c) => !collector.seen.has(c.id ?? ""))
  for (const call of subCalls) collector.seen.add(call.id ?? "")
  // A helper belongs, whole, to the task its session was on when it started.
  if (!owns(firstAt(subCalls))) return
  const stem = file.slice(file.lastIndexOf("/") + 1).replace(/\.jsonl$/, "")
  const row = collector.rowOf(parsedSub, stem, await describedAs(collector.ctx, file))
  const subSession = basename(file, ".jsonl")
  for (const call of subCalls) collector.record("claude-code", subSession, call, row)
}

export async function collectClaudeNote(
  collector: CostCollector,
  note: SessionNote,
  claimed: boolean,
): Promise<void> {
  const { ctx, task, home, knownSessions, seen, ours } = collector
  const files = await claudeFiles(ctx, home, note.id)
  if (files === null) {
    if (!knownSessions.has(`${note.agent}:${note.id}`)) collector.missing++
    return
  }
  const counted = new Set(seen)
  const parsedMain = await indexedTranscript(ctx, files.main, "claude-code")
  const mainCalls = parsedMain.calls.filter((c) => !counted.has(c.id ?? ""))
  for (const call of mainCalls) counted.add(call.id ?? "")
  if (!claimed && !(await ours(parsedMain.cwd))) return
  for (const id of counted) seen.add(id)
  // One session may plan one task and build another: each call goes to the task it was on.
  const owns = ownedBy(await timelineOf(ctx, note, task), task, claimed)
  for (const call of mainCalls)
    if (owns(call.at)) collector.record("claude-code", note.id, call, null)
  for (const file of files.subagents) await collectClaudeSubagent(collector, file, owns)
}

export async function collectRecordNote(
  collector: CostCollector,
  note: SessionNote,
  claimed: boolean,
): Promise<void> {
  if (!readsRecordCost(note.agent)) return
  // Grok, Antigravity and Copilot: the session's own record, read with the usage count's parser.
  const path = sessionRecordPath(collector.ctx, note.agent, note.id, {
    cwd: collector.task.repoRoot,
    runtimeDir: collector.task.runtimeDir,
  })
  if (path === null) {
    if (!collector.knownSessions.has(`${note.agent}:${note.id}`)) collector.missing++
    return
  }
  const key = `${note.agent}:${note.id}`
  if (collector.countedNative.has(key)) return
  collector.countedNative.add(key)
  const owns = ownedBy(
    await timelineOf(collector.ctx, note, collector.task),
    collector.task,
    claimed,
  )
  for (const call of await recordCalls(collector.ctx, note.agent, path))
    if (owns(call.at)) collector.record(note.agent, note.id, call, null)
}
