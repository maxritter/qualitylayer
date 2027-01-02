// The events of GitHub one automation has not dealt with yet. Each start is written down before it begins
// and again once its run is there, so neither a crash in between nor a restart loses or doubles one.

import type { Ctx } from "../../ctx.ts"
import { watchedRepositories } from "./automation-deltas.ts"
import type { TickInput } from "./automation-start.ts"
import { githubEventOf } from "./github-event-names.ts"
import {
  type Found,
  type GithubEvent,
  OVERLAP_MS,
  placeOnGithub,
  readGithubEvents,
  signedInLogin,
} from "./github-events.ts"
import { listFactoryRuns } from "./run-index.ts"
import {
  changeSchedulerEntry,
  type EventMark,
  type EventMemory,
  readSchedulerEntry,
  type SourceMemory,
} from "./scheduler-state.ts"

const NONE: EventMemory = { sources: {} }

export const listensToGithub = ({ automation }: Pick<TickInput, "automation">): boolean =>
  automation.triggers.some((trigger) => githubEventOf(trigger) !== null)

/** Whether only the account signed in to `gh` starts it: the yes is then for that account. */
export const startsByLogin = (input: Pick<TickInput, "automation">): boolean =>
  input.automation.from === undefined && listensToGithub(input)

const change = (
  ctx: Ctx,
  { ref, automation }: TickInput,
  changed: (events: EventMemory) => EventMemory | undefined,
): Promise<void> =>
  changeSchedulerEntry(ctx, ref, automation.id, (kept) => ({
    ...kept,
    events: changed(kept.events ?? NONE),
  }))

/** What GitHub shows since then, and the account whose events count when the file names nobody. */
async function look(
  ctx: Ctx,
  input: TickInput,
  kept: string | undefined,
  newestOf: (source: string) => number | undefined,
) {
  const { automation, checkoutRoot } = input
  const login = startsByLogin(input) ? (kept ?? (await signedInLogin(ctx, checkoutRoot))) : null
  const watched = await watchedRepositories(ctx, input)
  const places = await Promise.all(watched.map(({ cwd, slug }) => placeOnGithub(ctx, cwd, slug)))
  const people = automation.from ?? (login === null ? [] : [login])
  const found = await readGithubEvents(ctx, {
    triggers: automation.triggers,
    places,
    people,
    newestOf,
  })
  return { found, ...(login === null ? {} : { login }) }
}

type Mark = GithubEvent["mark"]

const tooOld = (mark: Mark, newest: number): boolean =>
  typeof mark === "number" && mark < newest - OVERLAP_MS

const isNew = ({ newest, seen }: SourceMemory, { name, mark }: GithubEvent): boolean =>
  seen[name] !== mark && !tooOld(mark, newest)

/** The source with everything that stands there dealt with; what its time alone rules out is forgotten. */
function caughtUp(kept: SourceMemory | undefined, found: Found): SourceMemory {
  const newest = Math.max(kept?.newest ?? 0, found.newest)
  const marks: [string, Mark][] = [
    ...Object.entries(kept?.seen ?? {}),
    ...found.events.map(({ name, mark }): [string, Mark] => [name, mark]),
  ]
  return { newest, seen: Object.fromEntries(marks.filter(([, mark]) => !tooOld(mark, newest))) }
}

function withSeen(kept: EventMemory, events: readonly EventMark[]): EventMemory {
  const sources = { ...kept.sources }
  for (const { source, name, mark } of events) {
    const known = sources[source]
    // One never looked at is noted as it stands at its first look.
    if (known) sources[source] = { ...known, seen: { ...known.seen, [name]: mark } }
  }
  return { ...kept, sources }
}

/** What was being started counts as dealt with. */
const dealtWith = ({ starting, ...kept }: EventMemory): EventMemory =>
  withSeen(kept, starting?.events ?? [])

const markOf = ({ source, name, mark }: EventMark): EventMark => ({ source, name, mark })

/** A start that failed, or whose process ended: done when its run is there, else its events are new again. */
async function settled(
  ctx: Ctx,
  { ref, automation }: TickInput,
  memory: EventMemory,
): Promise<EventMemory> {
  const { starting, ...kept } = memory
  if (!starting) return memory
  const isThere = (await listFactoryRuns(ctx, ref)).some(
    ({ trigger }) =>
      trigger.kind === "automation" &&
      trigger.automationId === automation.id &&
      trigger.eventKey === starting.key,
  )
  return isThere ? dealtWith(memory) : kept
}

/**
 * Takes what GitHub shows now as known, at the person's yes: only what comes after it starts something, and
 * what already waited when it was switched off.
 */
export async function noteGithub(ctx: Ctx, input: TickInput): Promise<void> {
  if (!listensToGithub(input)) return change(ctx, input, () => undefined)
  const before = (await readSchedulerEntry(ctx, input.ref, input.automation.id))?.events ?? NONE
  const { waiting = [] } = before
  // Where something waits, the source stays as the last look left it, or what waits would be too old.
  const held = ({ sources }: EventMemory): EventMemory["sources"] =>
    Object.fromEntries(
      Object.entries(sources).filter(([name]) => waiting.some(({ source }) => source === name)),
    )
  const { fresh, memory } = await compared(ctx, input, { sources: held(before) })
  const waited = new Set(waiting.map((event) => JSON.stringify(markOf(event))))
  const meanwhile = fresh.filter((event) => !waited.has(JSON.stringify(markOf(event))))
  // A start may still be at work, so what it notes itself is read again here.
  await change(ctx, input, (kept) => {
    const sources = { ...memory.sources, ...held(kept) }
    return withSeen({ ...memory, sources, waiting, starting: kept.starting }, meanwhile)
  })
}

/** What is new since this memory, and the memory once a source with nothing new has caught up. */
async function compared(ctx: Ctx, input: TickInput, before: EventMemory) {
  const newestOf = (source: string) => before.sources[source]?.newest
  const { found, ...login } = await look(ctx, input, before.login, newestOf)
  const fresh: GithubEvent[] = []
  const sources: EventMemory["sources"] = {}
  for (const each of found) {
    const kept = before.sources[each.source]
    // A source read for the first time has nothing new: it is noted as it stands.
    const news = kept ? each.events.filter((event) => isNew(kept, event)) : []
    fresh.push(...news)
    sources[each.source] = kept && news.length > 0 ? kept : caughtUp(kept, each)
  }
  const waiting = fresh.length > 0 ? { waiting: fresh.map(markOf) } : {}
  const memory: EventMemory = { ...login, sources, ...waiting }
  return { fresh: oldestFirst(fresh), memory }
}

const oldestFirst = (events: readonly GithubEvent[]) => [...events].sort((a, b) => a.at - b.at)

/**
 * What there is for it now, dealt with or not, for `login` or else the account signed in now: each open
 * issue with its label, each red pull request and the newest push of a branch, the newest of all last.
 */
export async function matchingNow(
  ctx: Ctx,
  input: TickInput,
  login: string | undefined,
): Promise<GithubEvent[]> {
  // A label may have been set long ago; of pushes only the newest counts.
  const newestOf = (source: string) => (source.startsWith("label ") ? 0 : undefined)
  const { found } = await look(ctx, input, login, newestOf)
  const holding = oldestFirst(found.flatMap(({ events }) => events)).filter(({ holds }) => holds)
  const latest = new Map(holding.map((event) => [`${event.source} ${event.about}`, event]))
  return oldestFirst([...latest.values()])
}

/** Whether a start has dealt with it already. */
export const isDealtWith = (
  memory: EventMemory | undefined,
  { source, name, mark }: GithubEvent,
): boolean => memory?.sources[source]?.seen[name] === mark

/** Why GitHub could not be read; the next look that can forgets it. */
export const noteUnread = (ctx: Ctx, input: TickInput, error: string): Promise<void> =>
  change(ctx, input, (kept) => ({ ...kept, error }))

/** What happened that no start has dealt with, the oldest first; why a look failed is kept. */
export async function newEvents(
  ctx: Ctx,
  input: TickInput,
  before: EventMemory | undefined,
): Promise<GithubEvent[]> {
  const known = { ...NONE, ...before }
  try {
    const { fresh, memory } = await compared(ctx, input, await settled(ctx, input, known))
    if (JSON.stringify(memory) !== JSON.stringify(before)) await change(ctx, input, () => memory)
    return fresh
  } catch (cause) {
    const error = cause instanceof Error ? cause.message : String(cause)
    if (error !== known.error) await noteUnread(ctx, input, error)
    return []
  }
}

/** Writes down what starts next, under the key its run will carry. */
export const noteStart = (
  ctx: Ctx,
  input: TickInput,
  key: string,
  events: readonly GithubEvent[],
): Promise<void> =>
  change(ctx, input, (kept) => ({
    ...kept,
    starting: { key, events: events.map(markOf) },
  }))

/** They started, or an agent read them: they start nothing again. */
export const noteSpent = (ctx: Ctx, input: TickInput): Promise<void> =>
  change(ctx, input, dealtWith)
