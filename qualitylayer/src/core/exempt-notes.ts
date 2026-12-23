// A card marked Trivial or Qualification is an approved exemption from the failing test: the judge
// is told it needs no red run, and a note that says it has none anyway stands for no finding. The
// brief (core/briefs.ts) prevents the note; this reads it out of the record when a judge wrote it
// regardless, so no reader of the record (the small change's findings, Review's items, the page)
// asks the person to answer it.

import type { Ctx } from "../ctx.ts"
import type { Verdict } from "./docs/build-log.ts"
import { allTasks } from "./docs/outline.ts"
import type { Task } from "./task/store.ts"
import { readOutline } from "./task-flow.ts"

const NO_RED_RUN = /failing test|red run|failed before|test failed|red check|test-first|test first/i

/** The cards a note names when it is about a missing red run; null for any other note. */
export function redRunNoteCards(text: string): string[] | null {
  if (!NO_RED_RUN.test(text)) return null
  const cards = [...text.matchAll(/\bT\d+\b/gi)].map((m) => m[0].toUpperCase())
  return cards.length > 0 ? cards : null
}

/** The ids of the Outline's Trivial and Qualification cards, upper case. */
export async function exemptCards(ctx: Ctx, task: Task): Promise<Set<string>> {
  const outline = await readOutline(ctx, task).catch(() => null)
  return new Set(
    outline === null
      ? []
      : allTasks(outline)
          .filter((c) => c.testFirst?.kind === "trivial" || c.testFirst?.kind === "qualification")
          .map((c) => c.id.toUpperCase()),
  )
}

type Noted = Pick<Verdict, "verdict" | "kind" | "text">

const aboutRedRun = (v: Noted) =>
  v.verdict === "NOTE" && v.kind === "review" && redRunNoteCards(v.text) !== null

/**
 * The verdicts without the review notes that only say an exempt card has no failing test. A note
 * that also names a card that owes one stays.
 */
export async function withoutExemptNotes<V extends Noted>(
  ctx: Ctx,
  task: Task,
  verdicts: readonly V[],
): Promise<V[]> {
  if (!verdicts.some(aboutRedRun)) return [...verdicts]
  const exempt = await exemptCards(ctx, task)
  return verdicts.filter(
    (v) => !aboutRedRun(v) || !(redRunNoteCards(v.text) ?? []).every((card) => exempt.has(card)),
  )
}
