// The person's comments on a stop's page: words on an element, an area or a passage, kept with where
// they were made. They wait at the stop and go back together with the decision; after a redraw the
// page is asked where each one stands now.

import type { ArtifactAnchor } from "../../../core/artifact/format.ts"
import type { Comment } from "../../../core/gate/comments.ts"
import type { TaskDetail } from "../../api.ts"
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

/** Where a comment was made, with what a redraw can find it by. */
export function anchorOf(mark: ArtifactMark): ArtifactAnchor {
  const box = mark.width !== undefined && mark.height !== undefined
  return {
    x: rounded(mark.x),
    y: rounded(mark.y),
    ...(mark.section ? { section: mark.section } : {}),
    kind: mark.mark === "region" ? "region" : mark.mark === "spot" ? "spot" : "element",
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
  }
}

/** What the page is asked: each comment by its id, its element, its section and its words. */
export const placesOf = (comments: readonly Comment[]): ArtifactPlace[] =>
  comments.flatMap(({ id, spot, quote }) =>
    spot === undefined
      ? []
      : [
          {
            key: id,
            y: spot.y,
            ...(spot.section ? { section: spot.section } : {}),
            ...(spot.target ? { target: spot.target } : {}),
            ...(quote && quote !== spot.section ? { quote } : {}),
          },
        ],
  )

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
  const words = [own, spot?.section, comment.quote, text].find(Boolean) ?? "The whole page"
  return {
    words,
    top: found !== undefined && found.how !== "gone" ? found.box.y : null,
    gone: found?.how === "gone",
  }
}
