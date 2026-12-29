// The recorded pictures as a result without a drawn page shows them: each under its name, and the state
// before the change right after the one that came of it, never as if it were the result.

import type { Ctx } from "../../ctx.ts"
import { type EvidenceRow, isBefore, isScreenRow } from "../review/screen-evidence.ts"
import { screenRows } from "../review/screens-store.ts"
import type { Task } from "../task/store.ts"

const PICTURES_SHOWN = 12

/** `side`: what the name or the time it was taken says; a picture that says neither shows the result. */
type Named = { file: string; name: string; side: "Before" | "After" | null }

const sideOf = (row: EvidenceRow, words: readonly string[]): Named["side"] => {
  // First or last in the name: "loans-before", never "stop-before-lunch".
  const ends = [words[0], words.at(-1)]
  if (isBefore(row) || ends.includes("before")) return "Before"
  return ends.includes("after") ? "After" : null
}

function namedPicture(row: EvidenceRow): Named[] {
  if (row.kind !== "picture" || !row.file) return []
  // A picture brought without a name is called by the result it shows.
  const words = isScreenRow(row) ? row.key.toLowerCase().split(/[-_#]+/) : []
  const name = words.join(" ").replace(/^(?:before|after)\b ?| ?\b(?:before|after)$/g, "")
  return [{ file: row.file, name: name || (row.asked ?? ""), side: sideOf(row, words) }]
}

const captionOf = ({ name, side }: Named, paired: boolean): string => {
  const called = `${name.charAt(0).toUpperCase()}${name.slice(1)}`
  return [side ?? (paired ? "After" : null), called].filter(Boolean).join(" · ") || "Picture"
}

/** The newest picture of each name and side, in the order they are shown, with the words under each. */
export async function picturesOf(ctx: Ctx, task: Task): Promise<{ file: string; label: string }[]> {
  const latest = new Map<string, Named>()
  for (const row of await screenRows(ctx, task).catch(() => []))
    for (const each of namedPicture(row))
      latest.set(isScreenRow(row) ? `${each.name}\n${each.side}` : each.file, each)
  const all = [...latest.values()].slice(-PICTURES_SHOWN)
  const before = all.filter(({ side }) => side === "Before")
  const now = all.filter(({ side }) => side !== "Before")
  const earlier = ({ name }: Named) => before.filter((each) => each.name === name)
  const last = before.filter(({ name }) => !now.some((each) => each.name === name))
  const shown = new Set([...now.flatMap((each) => [each, ...earlier(each)]), ...last])
  return [...shown].map((each) => ({
    file: each.file,
    label: captionOf(each, earlier(each).length > 0),
  }))
}
