// Whether what leaves holds something that looks like a key. It is told, not removed: only the person
// knows whether `sk_live_…` on a design is a sample. The key itself is never repeated.

import { err, ok, type Result } from "../../ctx.ts"
import { knownKeysIn } from "../need/key.ts"
import { FILE_GROUPS, textOf } from "./bundle.ts"
import type { Gathered } from "./gather.ts"
import { isTextFile } from "./paths.ts"
import type { FoundKey } from "./types.ts"
import { oneLine } from "./words.ts"

/** A picture or font inside the text is random letters and holds no key. */
const INLINE_DATA = /data:[\w.+/-]+;base64,[A-Za-z0-9+/=]+/g

/** `\\nghp_…` in a script or in JSON: the letter of the line end is no part of what follows it. */
const ESCAPED = /\\[nrtbfv"'`/]/g
const readable = (text: string) => text.replace(INLINE_DATA, "").replace(ESCAPED, " ")

/** Where a key can stand, as a refusal says it. `%` is a name, said only when no key is in it. */
const PLACES = {
  title: "in the title",
  description: "in the description",
  page: "in the page",
  text: "in its text",
  part: ["in “%”", "in one of the pages"],
  file: ["in %", "in a file"],
  design: ["in the design %", "in a design"],
  notes: ["in the variations and notes of %", "in the variations and notes"],
  comment: ["in a comment on “%”", "in a comment"],
  name: "in the name of a file",
} as const satisfies Record<string, string | readonly [string, string]>

/** A text that would leave, and where it stands. `name` is somebody's words. */
export type Leaving = { place: keyof typeof PLACES; name?: string | undefined; text: string }

const short = (words: string) => oneLine(words, 60)
const holdsKey = (text: string) => knownKeysIn(readable(text)).length > 0

/** The place in words. A name that holds a key itself is left out, whole, before it is shortened. */
function placeWords({ place, name }: Leaving): string {
  const words = PLACES[place]
  if (typeof words === "string") return words
  const [named, plain] = words
  return name && !holdsKey(name) ? named.replaceAll("%", () => short(name)) : plain
}

/** Each likely key at the first place it stands. */
export function foundKeys(texts: readonly Leaving[]): FoundKey[] {
  const seen = new Set<string>()
  return texts.flatMap((leaving) =>
    knownKeysIn(readable(leaving.text)).flatMap(({ key, what }) => {
      if (seen.has(key)) return []
      seen.add(key)
      return [{ what, where: placeWords(leaving) }]
    }),
  )
}

/** How a file of each group is called. */
const GROUP_PLACES = {
  files: (path: string) => ({ place: "file" as const, name: path }),
  canvases: (path: string) => ({ place: "notes" as const, name: path.replace(/\.json$/, "") }),
  documents: () => ({ place: "text" as const }),
  designs: (path: string) => ({ place: "design" as const, name: path }),
} satisfies Record<(typeof FILE_GROUPS)[number], (path: string) => Omit<Leaving, "text">>

/**
 * Everything that is packed with a page, field by field, under the name a person knows it by. Every
 * field of a comment is among them, seen on the card or not.
 */
export function packedTexts(gathered: Gathered): Leaving[] {
  const { shape, title, purpose, omitted, comments } = gathered
  const groups = FILE_GROUPS.flatMap((group) =>
    gathered[group].map((file) => ({
      ...(shape === "page" && group === "files"
        ? { place: "page" as const }
        : GROUP_PLACES[group](file.path)),
      // A picture can hold words too, in what a program wrote into it.
      text: isTextFile(file.path) ? textOf(file) : Buffer.from(file.bytes).toString("latin1"),
    })),
  )
  const names = FILE_GROUPS.flatMap((group) => gathered[group].map(({ path }) => path))
  return [
    {
      place: "title",
      text: [title, ...gathered.readable.map((page) => page.title)].join("\n"),
    },
    { place: "description", text: purpose },
    ...groups,
    ...comments.map((comment) => ({
      place: "comment" as const,
      name: comment.section ?? comment.quote,
      text: JSON.stringify(comment),
    })),
    { place: "name", text: [...names, ...omitted].join("\n") },
  ]
}

const FOUND_MAX = 10
const listed = (found: readonly FoundKey[]): string => {
  const more = found.length > 3 ? ` and ${found.length - 3} more` : ""
  return found
    .slice(0, 3)
    .map(({ what, where }) => `${what} ${where}`)
    .join(", ")
    .concat(more)
}

/** What the command says before it stops. */
export const keyWarning = (found: readonly FoundKey[]): string | undefined =>
  found.length === 0
    ? undefined
    : `This looks like a key: ${listed(found)}. Take it out before you share, or make sure it is only a sample.`

/**
 * Lets what was looked through go only without a likely key, or with the person's word for exactly
 * this: `asks` stands for the bytes that would leave, and an earlier refusal named it.
 */
export function withoutKeys(
  found: readonly FoundKey[],
  { asks, confirm }: { asks: string; confirm?: string | undefined },
): Result<null> {
  const warning = keyWarning(found)
  if (warning === undefined || confirm === asks) return ok(null)
  return err({
    ...{
      code: "share_refused",
      reason: "secret",
      message: `Nothing left this computer. ${warning}`,
    },
    ...{ found: found.slice(0, FOUND_MAX), confirm: asks },
  })
}
