// The comments a person makes on a stop's page while it waits for them: saved as they write them, found
// again on the page after a redraw, and shown as numbered pins until the decision takes them along.

import { useCallback, useMemo, useState } from "react"
import { toast } from "sonner"
import type { Comment } from "../../../core/gate/comments.ts"
import type { Api, TaskDetail } from "../../api.ts"
import type { ArtifactPinOverlay, LocatedPlace } from "../../artifact/ArtifactPageFrame.tsx"
import { isPlaceOf, pageComments, placeOfComment, placesOf } from "./page-comments.ts"
import { commentAnchor, type KeepComment } from "./use-page-ask.ts"

const EMPTY: readonly LocatedPlace[] = []

function pinsOf(
  comments: readonly Comment[],
  located: readonly LocatedPlace[],
): ArtifactPinOverlay[] {
  return comments.flatMap(({ id }, at): ArtifactPinOverlay[] => {
    return located.flatMap((place) =>
      place.how === "gone" || place.hidden || !isPlaceOf(place.key, id)
        ? []
        : [{ num: at + 1, kind: "pending" as const, ...place.box }],
    )
  })
}

export function useStopComments({
  task,
  file,
  waits,
  api,
  reload,
}: {
  task: TaskDetail
  file: string | null
  /** The stop waits for a decision that takes the comments along. */
  waits: boolean
  api: Pick<Api, "artifactComment" | "artifactResolve"> | undefined
  reload: (() => void) | undefined
}) {
  const comments = useMemo(() => (file === null ? [] : pageComments(task, file)), [task, file])
  // A stable array while the comments are the same, or the page is asked again on every draw.
  const key = comments.map(({ id }) => id).join("\n")
  // biome-ignore lint/correctness/useExhaustiveDependencies: the ids stand for the comments
  const places = useMemo(() => placesOf(comments), [key])
  const [found, setFound] = useState<{ file: string | null; places: LocatedPlace[] } | null>(null)
  const located = found !== null && found.file === file ? found.places : EMPTY
  const pins = useMemo(() => pinsOf(comments, located), [comments, located])
  const where = useMemo(() => ({ scope: "task" as const, id: task.id }), [task.id])
  const keep = useCallback<KeepComment>(
    async (text, mark) => {
      if (api === undefined || file === null) throw new Error("Comments need the App.")
      await api.artifactComment(where, file, text, commentAnchor(mark))
      reload?.()
    },
    [api, file, where, reload],
  )
  const remove = (id: string) => {
    if (api === undefined || file === null) return
    void api.artifactResolve(where, file, id).then(
      () => reload?.(),
      (cause: unknown) =>
        toast.error(cause instanceof Error ? cause.message : "The comment was not removed."),
    )
  }
  const onLocated = useCallback((said: LocatedPlace[]) => setFound({ file, places: said }), [file])
  return {
    comments,
    places,
    pins,
    keep: waits ? keep : undefined,
    onLocated,
    place: (comment: Comment) => placeOfComment(comment, located),
    remove,
  }
}
