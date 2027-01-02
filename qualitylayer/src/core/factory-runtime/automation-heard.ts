// What events of GitHub start: one round or one report for all of them, or a Task for each.

import {
  isDealtWith,
  listensToGithub,
  matchingNow,
  newEvents,
  noteSpent,
  noteStart,
} from "./automation-events.ts"
import {
  askedKey,
  barred,
  dispatcherOf,
  type Ending,
  forgeOf,
  isTimed,
  reportsOnly,
  reportUnderRuns,
  roundOf,
  startsRound,
  type Tick,
  type TickInput,
} from "./automation-start.ts"
import { aroundIssues, type GithubEvent } from "./github-events.ts"
import { wrapUntrustedInboundEvent } from "./untrusted-event.ts"

/** One report or one round for all of them, or a Task for the one it is given. */
async function startOnce(
  tick: Tick,
  eventKey: string,
  events: readonly GithubEvent[],
): Promise<Ending> {
  const { ctx, input } = tick
  const factsOf = (pull: boolean) =>
    events.filter((each) => each.pull === pull).map(({ facts }) => facts)
  // A round may act on the pull requests under `items`.
  const heard = { items: factsOf(true), events: factsOf(false) }
  const ending: Ending = { outcome: "dispatched", dispatched: 1 }
  if (reportsOnly(input)) {
    const around = await aroundIssues(ctx, input.checkoutRoot, events)
    return reportUnderRuns(tick, [], wrapUntrustedInboundEvent({ ...heard, ...around }), ending)
  }
  if (startsRound(input)) {
    const envelope = wrapUntrustedInboundEvent(heard)
    const event = { eventKey, untrustedEnvelope: envelope, changes: envelope }
    return roundOf(tick, true, { ...event, started: ending })
  }
  const [event] = events
  if (!event) return { outcome: "no-op" }
  const untrustedEnvelope = wrapUntrustedInboundEvent(event.facts)
  await dispatcherOf(tick)({ eventKey, title: event.title, untrustedEnvelope })
  return ending
}

/** Starts for events under one key. One that did not work out is settled by the next look. */
async function startHeard(
  tick: Tick,
  eventKey: string,
  events: readonly GithubEvent[],
): Promise<Ending> {
  const { ctx, input } = tick
  await noteStart(ctx, input, eventKey, events)
  const begun = async () => {
    // The yes first: events not noted as spent are settled by the next look, a yes is not.
    await tick.begun?.()
    await noteSpent(ctx, input)
  }
  const ending = await startOnce({ ...tick, begun }, eventKey, events)
  // A round with nothing open for it has dealt with them too.
  if (ending.outcome === "no-op") await noteSpent(ctx, input)
  return ending
}

/** A report or a round takes all events at once; a Task takes one. */
const takesAll = (input: TickInput): boolean => startsRound(input) || reportsOnly(input)

/** What is new on GitHub starts one round or one report, or a task for each event; null: nothing is. */
export async function startForEvents(tick: Tick): Promise<Ending | null> {
  const { ctx, input, prev } = tick
  const fresh = await newEvents(ctx, input, prev.events)
  if (fresh.length === 0) return null
  let ending: Ending = { outcome: "no-op" }
  let dispatched = 0
  for (const events of takesAll(input) ? [fresh] : fresh.map((event) => [event])) {
    // What is left is still new once it is on again.
    const stop = await barred(tick)
    if (stop) return { ...stop, dispatched }
    ending = await startHeard(tick, events.map(({ key }) => key).join(", "), events)
    dispatched += ending.dispatched ?? 0
  }
  return { ...ending, dispatched }
}

/** Whether only events start it: no schedule, and no pull requests it watches. */
export const onlyListens = (input: TickInput): boolean =>
  listensToGithub(input) && !isTimed(input) && !forgeOf(input)

/**
 * Run now where only events start it: with what there is for it now. Of Tasks it opens one, for the newest
 * that had none yet, or else for the newest.
 */
export async function startMatching(tick: Tick): Promise<Ending> {
  const { ctx, input, prev, login } = tick
  const matching = await matchingNow(ctx, input, login)
  if (matching.length === 0) return { outcome: "no-op" }
  const unread = matching.filter((event) => !isDealtWith(prev.events, event))
  const newest = (unread.length > 0 ? unread : matching).slice(-1)
  return startHeard(tick, askedKey(tick), takesAll(input) ? matching : newest)
}
