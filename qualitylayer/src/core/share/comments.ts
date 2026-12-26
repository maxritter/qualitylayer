// Open comments on their way out and in. Out: the person's own open words and their place, nothing
// about who, when or what an agent did with them. In: a reader's proposal, quoted wherever an agent
// meets it.

import { spotOf } from "../../server/artifact-spot.ts"
import type { ArtifactAnchor, ArtifactElementRef } from "../artifact/format.ts"
import type { Comment } from "../gate/comment-types.ts"
import { type Cleaner, cleaned } from "./clean.ts"
import { SHARE_COMMENT_MAX, SHARE_COMMENTS_MAX } from "./limits.ts"
import type { SharedComment } from "./types.ts"
import { oneLine, plainWords } from "./words.ts"

/** What an answer, a decision or a line of code leaves on a comment. */
const TAKEN = [
  "resolved",
  "answered",
  "answer",
  "round",
  "source",
  "kind",
  "originQuestion",
  "anchor",
  "build",
] as const satisfies readonly (keyof Comment)[]

/** Still open, and words the person wrote on a page or a plan. */
const isOpen = (comment: Comment): boolean =>
  comment.for !== "pull-request" && TAKEN.every((field) => comment[field] === undefined)

function withoutFile({ file: _file, ...target }: ArtifactElementRef): ArtifactElementRef {
  return target
}

/** The words selected there stand beside the comment (`quote`), the other places chosen stay here. */
function sharedSpot({ quote: _quote, places: _places, ...spot }: ArtifactAnchor): ArtifactAnchor {
  return {
    ...spot,
    ...(spot.target ? { target: withoutFile(spot.target) } : {}),
    ...(spot.targets ? { targets: spot.targets.map(withoutFile) } : {}),
  }
}

/** The open comments on `docs` (a file, or the pages of a folder), as they may leave. */
export function openComments(
  comments: readonly Comment[],
  docs: ReadonlySet<string>,
  clean: Cleaner,
): SharedComment[] {
  return comments
    .filter((comment) => docs.has(comment.doc) && isOpen(comment) && comment.remark.trim() !== "")
    .slice(0, SHARE_COMMENTS_MAX)
    .map(({ doc, remark, quote = "", section, spot }) => ({
      remark: clean(remark),
      ...(quote || spot?.quote ? { quote: clean(quote || (spot?.quote ?? "")) } : {}),
      ...((section ?? spot?.section) ? { section: clean(section ?? spot?.section ?? "") } : {}),
      ...(docs.size > 1 ? { page: doc.split("/").at(-1) ?? "" } : {}),
      ...(spot ? { spot: cleaned(sharedSpot(spot), clean) } : {}),
    }))
}

function readComment(value: unknown): SharedComment[] {
  if (typeof value !== "object" || value === null) return []
  const { remark, quote, section, page, spot } = value as Record<string, unknown>
  const text = (field: unknown, max: number) =>
    typeof field === "string" ? oneLine(field.slice(0, max * 4), max) : ""
  if (typeof remark !== "string" || plainWords(remark, SHARE_COMMENT_MAX) === "") return []
  const [quoted, part, on] = [text(quote, 1000), text(section, 200), text(page, 120)]
  const place = spotOf(spot)
  return [
    {
      remark: plainWords(remark, SHARE_COMMENT_MAX),
      ...(quoted ? { quote: quoted } : {}),
      ...(part ? { section: part } : {}),
      ...(on ? { page: on } : {}),
      ...(place ? { spot: sharedSpot(place) } : {}),
    },
  ]
}

export const readComments = (value: unknown): SharedComment[] =>
  Array.isArray(value) ? value.slice(0, SHARE_COMMENTS_MAX).flatMap(readComment) : []

/** Where a comment is, in words. */
export function placeWords({ page, section, quote }: SharedComment): string {
  const at = [page, section].filter(Boolean).join(", ")
  return [at, quote ? `“${quote}”` : ""].filter(Boolean).join(": ")
}

/** The comments as one text, for a note a person reads or a quoted block an agent gets. */
export const commentsText = (comments: readonly SharedComment[]): string =>
  comments
    .map((comment) => {
      const place = placeWords(comment)
      return `- ${place ? `On ${place}: ` : ""}${comment.remark.replaceAll("\n", "\n  ")}`
    })
    .join("\n")
