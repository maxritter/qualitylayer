// The recorded pictures as a result without a drawn page shows them: a few, each under its name, and the
// state before the change right before the one that came of it. Screens in the App holds all of them.

import type { Ctx } from "../../ctx.ts"
import { type EvidenceRow, isBefore, isScreenRow } from "../review/screen-evidence.ts"
import { screenRows } from "../review/screens-store.ts"
import type { Task } from "../task/store.ts"

const PICTURES_SHOWN = 4

/** `side`: what the name or the time it was taken says; a picture that says neither shows the result. */
type Named = { file: string; name: string; side: "Before" | "After" | null }

const sideOf = (row: EvidenceRow, words: readonly string[]): Named["side"] => {
  // First or last in the name: "loans-before", never "stop-before-lunch".
  const ends = [words[0], words.at(-1)]
  if (isBefore(row) || ends.includes("before")) return "Before"
  return ends.includes("after") ? "After" : null
}

/** What a file is called where nobody gave it a name: "screenshot", "img", or no word at all. */
const NO_NAME = /^(?:screen(?:shot)?|shot|image|img|picture|pic|tmp|out(?:put)?|\d+|[0-9a-f]{8,})$/

function namedPicture(row: EvidenceRow): Named[] {
  if (row.kind !== "picture" || !row.file) return []
  const called = isScreenRow(row) ? row.key : (row.name ?? "")
  const words = called
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "" && !NO_NAME.test(word))
  const name = words.join(" ").replace(/^(?:before|after)\b ?| ?\b(?:before|after)$/g, "")
  return [{ file: row.file, name, side: sideOf(row, words) }]
}

const captionOf = ({ name, side }: Named, paired: boolean): string => {
  const called = `${name.charAt(0).toUpperCase()}${name.slice(1)}`
  return (
    [side ?? (paired ? "After" : null), called].filter(Boolean).join(" · ") || "The product now"
  )
}

/** The newest picture of each name and side, in the order they are shown, with the words under each. */
export async function picturesOf(ctx: Ctx, task: Task): Promise<{ file: string; label: string }[]> {
  const latest = new Map<string, Named>()
  // The same picture kept for two points is one, and so are two of one name.
  for (const row of await screenRows(ctx, task).catch(() => []))
    for (const each of namedPicture(row))
      latest.set(each.name === "" ? `${row.shotDigest}` : `${each.name}\n${each.side}`, each)
  const all = [...latest.values()]
  const before = all.filter(({ side }) => side === "Before")
  const now = all.filter(({ side }) => side !== "Before")
  // Each result with at most one picture from before it, so the first places always hold a result.
  const pairs = now.map((each) => {
    const at = before.findIndex(({ name }) => name === each.name)
    return [...(at < 0 ? [] : before.splice(at, 1)), each]
  })
  return [...pairs, ...before.map((each) => [each])]
    .flatMap((pair) =>
      pair.map((each) => ({ file: each.file, label: captionOf(each, pair.length > 1) })),
    )
    .slice(0, PICTURES_SHOWN)
}
