// What of a pull request asks for the person: the threads nobody settled here, the failing checks and
// gates, a request for changes, a conflict, a gate that only they can get further.

import type { Ctx } from "../../ctx.ts"
import { byCode } from "../code-order.ts"
import { readReview } from "../review/threads.ts"
import { needsTriage } from "../review/triage.ts"
import type { Task } from "../task/store.ts"
import {
  gateChecks,
  gateWords,
  type PersonGate,
  personGate,
  stillFollowed,
} from "./pr-gate-words.ts"
import type { PrThreadRow, PullRequestRecord } from "./pr-record.ts"

/** A thread settled on this side: when the last word of the review log on it was said, and which GitHub comments it holds. */
type Settled = { at: number; held: Set<string> }

/** The threads of the pull request the review log shows settled on this side: decided, answered or resolved. */
export async function settledThreads(ctx: Ctx, task: Task): Promise<Map<string, Settled>> {
  const review = await readReview(ctx, task)
  const settled = new Map<string, Settled>()
  for (const t of review.threads) {
    if (!t.id.startsWith("pr:") || (t.state === "open" && needsTriage(t))) continue
    settled.set(t.id.slice(3), {
      at: Math.max(t.decision?.at ?? 0, ...t.messages.map((m) => m.at)),
      held: new Set(t.messages.flatMap((m) => (m.ref !== undefined ? [m.ref] : []))),
    })
  }
  return settled
}

/**
 * A reviewer wrote on a settled thread after it was settled, and the review log has not taken the
 * comment in yet (`/ql review` does, and then the log itself says whether the thread needs the person).
 * The person's own comments never ask for them.
 */
function heardAgain(row: PrThreadRow, settled: Settled): boolean {
  const last = row.latest
  return last !== null && !last.mine && !settled.held.has(last.id) && last.at > settled.at
}

/** What the pull request holds that asks for the person, as one line to compare: a new thread or check changes it. */
const signatureOf = (
  threads: string[],
  failing: string[],
  changes: boolean,
  conflict = false,
  person: PersonGate | null = null,
): string =>
  threads.length + failing.length === 0 && !changes && !conflict && person === null
    ? ""
    : JSON.stringify([
        [...threads].sort(byCode),
        [...failing].sort(byCode),
        changes,
        ...(conflict ? [true] : []),
        ...(person === null ? [] : [gateWords(person)]),
      ])

/** What of a pull request asks for the person right now, before they chose to leave it; a merged one only by its gates. */
export async function askingOf(ctx: Ctx, task: Task, record: PullRequestRecord) {
  // A gate after the merge that ran out of time asks no more.
  const counts = stillFollowed(record)
  const person = counts ? personGate(record) : null
  const gates = counts ? gateChecks(record).filter((c) => c.result === "failed") : []
  if (record.state === "merged") {
    const names = gates.map((c) => c.name)
    const signature = signatureOf([], names, false, false, person)
    return { threads: [], failing: gates, changes: false, conflict: false, person, signature }
  }
  const settled = await settledThreads(ctx, task)
  // A held thread waits under Reviews for the person's hand-over, not in Your turn.
  const threads = record.threads.filter((t) => {
    if (t.outside === true) return false
    const done = settled.get(t.id)
    return done === undefined || heardAgain(t, done)
  })
  const failing = [...record.checks.filter((c) => c.result === "failed"), ...gates]
  const changes = record.changesRequested && threads.length === 0 && settled.size === 0
  const conflict = record.conflicting === true
  const signature = signatureOf(
    threads.map((t) => t.id),
    failing.map((c) => c.name),
    changes,
    conflict,
    person,
  )
  return { threads, failing, changes, conflict, person, signature }
}
