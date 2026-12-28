// What `artifact check --render` says of words, diagrams and sides of a switch a person cannot see whole.

import type { PageCut } from "../../core/artifact/page-cut.ts"
import type { ShotDiagnostics } from "../../server/render.ts"
import type { View } from "./artifact-render.ts"

/** One page repeats a fault more often than a reader needs it said. */
const TOLD = 12

function wordsOf(cut: PageCut): { rule: string; message: string } {
  const on = cut.view === undefined ? "" : `, on the side "${cut.view}"`
  if (cut.kind === "empty")
    return { rule: "blank-view", message: `the side "${cut.text}" of a switch shows nothing` }
  if (cut.kind === "picture")
    return { rule: "broken-picture", message: `the picture "${cut.text}"${on} cannot be drawn` }
  const past = `runs ${cut.by}px past the ${cut.side} of ${cut.box}`
  return cut.kind === "diagram"
    ? {
        rule: "cut-diagram",
        message: `the diagram "${cut.text}"${on} ${past}, so a part of it is out of sight; draw it narrower (top to bottom, shorter names, fewer parts side by side)`,
      }
    : {
        rule: "cut-text",
        message: `"${cut.text}"${on} ${past}, which cuts it off; give it room, let it wrap, or shorten it with text-overflow: ellipsis where that is meant`,
      }
}

/** Each fault once for a width, with how often it is there. */
export function cutFindings(
  drawn: readonly (Pick<View, "width"> & Pick<ShotDiagnostics, "cuts">)[],
): { rule: string; message: string }[] {
  return drawn.flatMap(({ width, cuts = [] }) => {
    const told = new Map<string, { rule: string; message: string; times: number }>()
    for (const cut of cuts) {
      const each = wordsOf(cut)
      const known = told.get(each.message)
      if (known) known.times++
      else told.set(each.message, { ...each, times: 1 })
    }
    const all = [...told.values()].map(({ rule, message, times }) => ({
      rule,
      message: `${width}px: ${message}${times > 1 ? ` (${times} times)` : ""}`,
    }))
    const more = all.length - TOLD
    return more <= 0
      ? all
      : [
          ...all.slice(0, TOLD),
          { rule: "cut-text", message: `${width}px: ${more} more are cut off or missing` },
        ]
  })
}
