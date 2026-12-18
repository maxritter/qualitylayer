import type { Fact, NowChip } from "../../step-page/bands/FactRow.tsx"
import type { ImplementView } from "../../step-page/state.ts"

const NOW_LABEL_MAX = 68

function clipLabel(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim()
  if (flat.length <= NOW_LABEL_MAX) return flat
  const cut = flat.slice(0, NOW_LABEL_MAX)
  const space = cut.lastIndexOf(" ")
  const trimmed = (space > 28 ? cut.slice(0, space) : cut).trimEnd()
  // Avoid leaving an unclosed backtick when clipping inline code.
  const backticks = (trimmed.match(/`/g) ?? []).length
  return `${backticks % 2 === 1 ? trimmed.replace(/`[^`]*$/, "").trimEnd() : trimmed}…`
}

/**
 * Single source of truth for Implement's header counts and active task chip, derived from the same
 * slice/card state rendered in the board so header counts and task spinners always agree.
 */
export function headerOf(
  view: ImplementView | undefined,
  underWay?: number,
  live = true,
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
  const cards = view.slices.flatMap((slice) => slice.cards ?? [])
  const buildingFromCards = cards.filter((card) => card.state === "building").length
  const running = !live ? 0 : cards.length > 0 ? buildingFromCards : (underWay ?? 0)
  const activeSlice =
    view.now !== undefined
      ? view.slices.find((slice) => slice.cards?.some((card) => card.id === view.now?.id))
      : undefined
  return {
    facts: [
      {
        value: `${done} of ${tasks}`,
        label: "tasks",
        bar: { done, total: tasks },
        ...(running > 0 ? { sub: `${running} running` } : {}),
      },
    ],
    now:
      view.now === undefined
        ? undefined
        : {
            id: view.now.id,
            label: clipLabel(view.now.title),
            ...(activeSlice !== undefined ? { target: `ib-slice-${activeSlice.n}` } : {}),
          },
  }
}
