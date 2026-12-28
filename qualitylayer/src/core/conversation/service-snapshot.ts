import { unverifiedNativeFields } from "../run/effective-native-settings.ts"
import type { JsonlMapper, NativeRun } from "./service.ts"
import { type CacheEntry, freshEntry } from "./service-cache.ts"
import { readTranscript } from "./service-read.ts"
import {
  CONVERSATION_LIMITS,
  type ConversationChecklist,
  type ConversationEvent,
  type ConversationSnapshot,
  type ConversationWorker,
} from "./types.ts"
import { claudeWorkerPath } from "./worker-location.ts"

export function claudeWorkers(
  entry: CacheEntry,
  path: string,
  mapper: JsonlMapper,
  initialBudget: number,
): ConversationWorker[] | undefined {
  if (!entry.workers) return undefined
  let budget = initialBudget
  const active = new Set(entry.workers.map((worker) => worker.callId))
  for (const id of entry.children.keys()) if (!active.has(id)) entry.children.delete(id)
  return entry.workers.map((worker, index) => {
    if (
      index >= CONVERSATION_LIMITS.workers ||
      worker.id === worker.callId ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(worker.id)
    )
      return worker
    const childPath = claudeWorkerPath(path, worker.id)
    if (!childPath) return worker
    let child = entry.children.get(worker.callId) ?? freshEntry(entry.generation, entry.lastRead)
    child.state ??= mapper.state(worker.callId)
    child = readTranscript(child, { path: childPath, mapper, budget, parent: worker.callId })
    budget = Math.max(0, budget - child.readBytes)
    entry.children.set(worker.callId, child)
    return {
      ...worker,
      ...(child.latestAt ? { updatedAt: child.latestAt } : {}),
      ...(child.activity ? { activity: child.activity } : {}),
      ...(child.usage ? usageOf(child) : {}),
    }
  })
}

/** Compacting, or a command the agent ran by itself, is no turn: the agent works or waits as before. */
const leavesTurn = (event: ConversationEvent): boolean =>
  event.kind === "compaction" || (event.kind === "user" && event.local === true)

export function derivedState(entry: CacheEntry): "working" | "idle" | undefined {
  if (entry.workers?.length || entry.workersIncomplete) return "working"
  let last: ConversationEvent | undefined
  for (const { event } of entry.events.values()) if (!leavesTurn(event)) last = event
  if (!last) return undefined
  return last.kind === "turn-end" || last.kind === "error" ? "idle" : "working"
}

export function usageOf(entry: CacheEntry, run?: NativeRun): Pick<ConversationSnapshot, "usage"> {
  const unknown = run ? unverifiedNativeFields(run, entry.usage?.settingsAt) : []
  if (!entry.hasMore) {
    if (!unknown.length) return entry.usage ? { usage: entry.usage } : {}
    return {
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        turns: 0,
        ...entry.usage,
        ...(unknown.includes("model") ? { model: undefined } : {}),
        ...(unknown.includes("effort") ? { effort: undefined } : {}),
        settingsUnknown: [...new Set([...(entry.usage?.settingsUnknown ?? []), ...unknown])],
      },
    }
  }
  return {
    usage: {
      ...entry.usage,
      input: entry.usage?.input ?? 0,
      output: entry.usage?.output ?? 0,
      cacheRead: entry.usage?.cacheRead ?? 0,
      cacheWrite: entry.usage?.cacheWrite ?? 0,
      turns: entry.usage?.turns ?? 0,
      model: undefined,
      effort: undefined,
      contextWindow: undefined,
      contextUsed: undefined,
      estimatedUsd: undefined,
      settingsUnknown: ["model", "effort"],
    },
  }
}

export function snapshotQuestion(entry: CacheEntry): ConversationSnapshot["question"] {
  if (!entry.question) return null
  return {
    ...entry.question,
    answerable: entry.question.answerable && !entry.hasMore,
    availability: entry.hasMore
      ? "catching-up"
      : (entry.question.availability ?? (entry.question.answerable ? "ready" : "unsupported")),
  }
}

export function snapshotChecklist(
  checklist: ConversationChecklist | null,
  scope: string,
  hasMore: boolean,
  captured: boolean,
): ConversationSnapshot["checklist"] {
  if (!checklist) return null
  return {
    ...checklist,
    scope,
    ...(hasMore && !captured ? { coverage: "incomplete" as const } : {}),
  }
}
