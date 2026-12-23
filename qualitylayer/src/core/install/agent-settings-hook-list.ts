// An event's list of hooks in an agent's settings: finding, placing and removing QualityLayer's own
// entry while every other entry stays as it is.

import { isDeepStrictEqual } from "node:util"

/** The command a hook runs: `command`, or `bash` for an agent that names one per shell (Copilot). */
export function handlerCommand(hook: unknown): unknown {
  const entry = hook as { command?: unknown; bash?: unknown } | null
  return entry?.command ?? entry?.bash
}

/** Whether a hook runs this command: a group with a `hooks` list, or a flat hook that is the command itself. */
export function runs(group: unknown, command: string): boolean {
  const entry = group as { hooks?: unknown } | null
  const handlers = Array.isArray(entry?.hooks) ? entry.hooks : [entry]
  return handlers.some((hook) => handlerCommand(hook) === command)
}

/**
 * The hooks of an event without ours: a flat hook goes whole, a group loses only our handler. The
 * person's handlers that shared our group stay: in their group, or, with `flat` (the event takes no
 * groups any more: Antigravity's Stop), each as a hook of its own, which is how that event reads them.
 */
export function withoutHook(groups: unknown[], command: string, flat = false): unknown[] {
  return groups.flatMap((group) => {
    if (!runs(group, command)) return [group]
    const entry = group as { hooks?: unknown }
    if (!Array.isArray(entry.hooks)) return []
    const hooks = entry.hooks.filter((handler) => handlerCommand(handler) !== command)
    if (hooks.length === 0) return []
    return flat ? hooks : [{ ...entry, hooks }]
  })
}

const handlersOf = (group: unknown): unknown[] | null => {
  const hooks = (group as { hooks?: unknown } | null)?.hooks
  return Array.isArray(hooks) ? hooks : null
}
/** No matcher, an empty one and `*` all match every tool. */
const matcherOf = (group: unknown): string => {
  const matcher = (group as { matcher?: unknown } | null)?.matcher
  return typeof matcher === "string" && matcher !== "*" ? matcher : ""
}
/** A handler as the agent reads it: `async: false` is the default an absent `async` means. */
const handlerShape = (handler: unknown): unknown => {
  const { async, ...rest } = (handler ?? {}) as Record<string, unknown>
  return async === true ? { ...rest, async } : rest
}

/** Whether an event's list runs our hook once, in the shape `entry` has now. */
export function hookIsCurrent(groups: unknown[], command: string, entry: unknown): boolean {
  const ours = groups.filter((group) => runs(group, command))
  const wanted = handlersOf(entry)
  const [group] = ours
  const handlers = handlersOf(group)
  if (ours.length !== 1 || (handlers === null) !== (wanted === null)) return false
  const own = (handlers ?? [group]).filter((handler) => handlerCommand(handler) === command)
  return (
    own.length === 1 &&
    matcherOf(group) === matcherOf(entry) &&
    isDeepStrictEqual(handlerShape(own[0]), handlerShape(wanted ? wanted[0] : entry))
  )
}

/**
 * An event's list with our hook as `entry`, in the place it had, or at the end. Codex trusts a hook
 * by its place, so the others keep theirs. A person's handlers that shared our group stay there.
 */
export function withCurrentHook(groups: unknown[], command: string, entry: unknown): unknown[] {
  const wanted = handlersOf(entry)
  let placed = false
  const next = groups.flatMap((group): unknown[] => {
    if (!runs(group, command)) return [group]
    const others = (handlersOf(group) ?? []).filter((one) => handlerCommand(one) !== command)
    if (!placed && others.length === 0) {
      placed = true
      return [entry]
    }
    if (!placed && wanted && matcherOf(group) === matcherOf(entry)) {
      placed = true
      const first = handlersOf(group)?.findIndex((one) => handlerCommand(one) === command) ?? 0
      return [{ ...(group as object), hooks: others.toSpliced(first, 0, wanted[0]) }]
    }
    return withoutHook([group], command, wanted === null)
  })
  return placed ? next : [...next, entry]
}
