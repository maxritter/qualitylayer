// The events of GitHub one automation has not dealt with yet. Each is written down before anything starts
// for it, so neither a restart nor a clock that went back starts a second round for the same one.

import type { Ctx } from "../../ctx.ts"
import { watchedRepositories } from "./automation-deltas.ts"
import type { TickInput } from "./automation-start.ts"
import { githubEventOf } from "./github-event-names.ts"
import {
  type Found,
  type GithubEvent,
  placeOnGithub,
  readGithubEvents,
  signedInLogin,
} from "./github-events.ts"
import { changeSchedulerEntry, type EventMemory } from "./scheduler-state.ts"

/** GitHub lists some events late: the last look and this one overlap by that much. */
const OVERLAP_MS = 10 * 60_000
const SEEN_MAX = 1000

export const listensToGithub = ({ automation }: Pick<TickInput, "automation">): boolean =>
  automation.triggers.some((trigger) => githubEventOf(trigger) !== null)

const change = (
  ctx: Ctx,
  { ref, automation }: TickInput,
  changed: (events: EventMemory) => EventMemory,
): Promise<void> =>
  changeSchedulerEntry(ctx, ref, automation.id, (kept) => ({
    ...kept,
    events: changed(kept.events ?? { seen: [], newest: 0 }),
  }))

async function read(ctx: Ctx, input: TickInput, since: number): Promise<Found> {
  const { automation, checkoutRoot } = input
  const [watched, login] = await Promise.all([
    watchedRepositories(ctx, input),
    automation.from ? null : signedInLogin(ctx, checkoutRoot),
  ])
  const places = await Promise.all(watched.map(({ cwd, slug }) => placeOnGithub(ctx, cwd, slug)))
  const people = automation.from ?? (login ? [login] : [])
  return readGithubEvents(ctx, { triggers: automation.triggers, places, people, since })
}

/** What one look found: the new ones, and the keys of those dealt with that still stand there. */
export type Heard = { fresh: GithubEvent[]; standing: string[]; newest: number }
const NOTHING: Heard = { fresh: [], standing: [], newest: 0 }

/** What happened since the trigger was switched on and no look has found yet; why one failed is kept. */
export async function newEvents(
  ctx: Ctx,
  input: TickInput,
  { enabledAt, before }: { enabledAt: number; before: EventMemory | undefined },
): Promise<Heard> {
  const { seen = [], newest = 0, error } = before ?? {}
  const since = Math.max(enabledAt, newest - OVERLAP_MS)
  let found: Found
  try {
    found = await read(ctx, input, since)
  } catch (cause) {
    const said = cause instanceof Error ? cause.message : String(cause)
    if (said !== error) await change(ctx, input, (events) => ({ ...events, error: said }))
    return NOTHING
  }
  const known = new Set(seen)
  const fresh = found.events.filter(
    // A check can fail on a pull request long after the newest event elsewhere.
    ({ key, at, pull }) => !known.has(key) && (at === null || at > (pull ? enabledAt : since)),
  )
  const standing = found.events.map(({ key }) => key).filter((key) => known.has(key))
  const moved = fresh.length === 0 && found.newest > newest
  if (moved || error !== undefined)
    await change(ctx, input, ({ error: _solved, ...events }) => ({
      ...events,
      ...(moved ? { newest: found.newest } : {}),
    }))
  return { fresh, standing, newest: found.newest }
}

/** Writes them down as dealt with; the answer takes that back, for a start that came to nothing. */
export async function takeUp(
  ctx: Ctx,
  input: TickInput,
  { fresh, standing, newest }: Heard,
): Promise<() => Promise<void>> {
  const keys = new Set(fresh.map(({ key }) => key))
  const latest = new Set([...standing, ...keys])
  let before = 0
  await change(ctx, input, (kept) => {
    before = kept.newest
    return {
      ...kept,
      seen: [...kept.seen.filter((key) => !latest.has(key)), ...latest].slice(-SEEN_MAX),
      newest: Math.max(kept.newest, newest),
    }
  })
  return () =>
    change(ctx, input, (kept) => ({
      ...kept,
      seen: kept.seen.filter((key) => !keys.has(key)),
      newest: before,
    }))
}
