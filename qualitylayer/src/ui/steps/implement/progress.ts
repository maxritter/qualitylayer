import { underWayWords } from "../../../core/live/liveness.ts"
import type { Fact, NowChip } from "../../step-page/bands/FactRow.tsx"
import type { ImplementView } from "../../step-page/state.ts"

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

/**
 * The header's one count and its one chip, from the same ticks the board draws: tasks done with a
 * bar and the slices done after it, and the task in work. A check that fails is the agents' to fix:
 * the header never says so, and a task being fixed reads as the task in work. Nothing is said about
 * the agent that its own page does not show.
 */
export function headerOf(
  view: ImplementView | undefined,
  underWay?: number,
): {
  facts: Fact[]
  now: NowChip | undefined
} {
  if (view === undefined || view.slices.length === 0) return { facts: [], now: undefined }
  const tasks = view.slices.reduce((sum, slice) => sum + slice.tasks, 0)
  const done = view.slices.reduce(
    (sum, slice) => sum + slice.segs.filter((g) => g === "d").length,
    0,
  )
  const under = underWayWords(underWay)
  return {
    facts: [
      {
        value: `${done} of ${tasks}`,
        label: "tasks",
        bar: { done, total: tasks },
        ...(under !== null ? { sub: under } : {}),
      },
    ],
    now: view.now === undefined ? undefined : { id: view.now.id, label: clip(view.now.title, 32) },
  }
}
