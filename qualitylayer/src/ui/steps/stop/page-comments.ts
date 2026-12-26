// The person's comments on a stop's page: words on an element, an area or a passage, kept with where
// they were made. They wait at the stop and go back together with the decision; after a redraw the
// page is asked where each one stands now.

import type { ArtifactAnchor } from "../../../core/artifact/format.ts"
import { textsChanged } from "../../../core/artifact/page-changes.ts"
import type { Comment } from "../../../core/gate/comments.ts"
import type { TaskDetail } from "../../api.ts"
import type { ArtifactPageMark } from "../../artifact/ArtifactPage.tsx"
import type {
  ArtifactMark,
  ArtifactPlace,
  LocatedPlace,
} from "../../artifact/ArtifactPageFrame.tsx"

/** The comments on this page that did not go back yet, oldest first. */
export const pageComments = (task: Pick<TaskDetail, "comments">, file: string): Comment[] =>
  task.comments
    .filter(
      ({ doc, source, delivered, answer, resolved }) =>
        doc === file &&
        delivered !== true &&
        [source, answer, resolved].every((settled) => settled === undefined),
    )
    .sort((a, b) => a.created - b.created)

const rounded = (n: number) => Math.max(0, Math.round(n))

const KINDS = { spot: "spot", region: "region", text: "text", element: "element" } as const

/** One place of a comment, with what a redraw can find it by. */
function placeOf(mark: ArtifactMark): Omit<ArtifactAnchor, "places"> {
  const box = mark.width !== undefined && mark.height !== undefined
  return {
    x: rounded(mark.x),
    y: rounded(mark.y),
    ...(mark.section ? { section: mark.section } : {}),
    kind: KINDS[mark.mark],
    ...(box
      ? {
          rect: {
            x: rounded(mark.x),
            y: rounded(mark.y),
            width: rounded(mark.width as number),
            height: rounded(mark.height as number),
          },
        }
      : {}),
    ...(mark.target ? { target: mark.target } : {}),
    ...(mark.targets?.length ? { targets: mark.targets } : {}),
    ...(mark.mark === "text" && mark.quote ? { quote: mark.quote } : {}),
  }
}

/** Where a comment was made: the last place chosen leads, the ones chosen before it go along. */
export function anchorOf(mark: ArtifactPageMark | ArtifactMark): ArtifactAnchor {
  const chosen = "controls" in mark ? (mark.controls?.places ?? []) : []
  const others = chosen.slice(0, -1).map(placeOf)
  return { ...placeOf(mark), ...(others.length > 0 ? { places: others } : {}) }
}

/** The page is asked about each place; the ones after the first carry a number behind the comment's id. */
const placeKey = (id: string, at: number) => (at === 0 ? id : `${id}#${at}`)
export const isPlaceOf = (key: string, id: string): boolean =>
  key === id || key.startsWith(`${id}#`)

type Spot = Omit<ArtifactAnchor, "places">

const placeToFind = (key: string, { y, section, target, quote }: Spot): ArtifactPlace => ({
  key,
  y,
  ...(section ? { section } : {}),
  ...(target ? { target } : {}),
  ...(quote ? { quote } : {}),
})

/** A comment kept before selected words had a field of their own holds them as its quote. */
const wordsOf = ({ spot, quote }: Comment): string | undefined =>
  spot?.quote ?? (quote === spot?.section ? undefined : quote || undefined)

/** What the page is asked: each place of a comment by its id, its element, its section and its words. */
export const placesOf = (comments: readonly Comment[]): ArtifactPlace[] =>
  comments.flatMap((comment) => {
    const { id, spot } = comment
    if (spot === undefined) return []
    const { places = [], ...lead } = spot
    return [{ ...lead, quote: wordsOf(comment) }, ...places].map((place, at) =>
      placeToFind(placeKey(id, at), place),
    )
  })

export type CommentPlace = {
  /** What the row says: the element's words, else its section. */
  words: string
  /** Where to scroll, in page pixels; null while the page has not said, or the place is gone. */
  top: number | null
  gone: boolean
}

/** An element's words past this are its content, not its name: the section says it better. */
const LONGEST_NAME = 80

export function placeOfComment(comment: Comment, located: readonly LocatedPlace[]): CommentPlace {
  const found = located.find((place) => place.key === comment.id)
  const { spot } = comment
  const text = spot?.target?.text?.trim() ?? ""
  const own = text.length <= LONGEST_NAME ? text : ""
  const said = [spot?.quote, own, spot?.section, comment.quote, text].find(Boolean)
  const more = spot?.places?.length ?? 0
  const whole = textsChanged(comment.remark) === null ? "The whole page" : "Page edits"
  const words = `${said ?? whole}${more > 0 ? ` and ${more} more` : ""}`
  return {
    words,
    top: found !== undefined && found.how !== "gone" ? found.box.y : null,
    gone: found?.how === "gone",
  }
}
