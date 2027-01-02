// What the person can put in the page's place, and how Edit ends before it stands there.

import { toast } from "sonner"
import type { CanvasMode } from "./canvas/DesignCanvas.tsx"
import type { useArtifactEditor } from "./edit/use-artifact-editor.ts"
import type { useEditDelivery } from "./edit/use-edit-delivery.ts"
import type { useArtifactChanges } from "./use-artifact-changes.ts"
import type { ArtifactCommentReview } from "./use-artifact-comment-review.ts"
import type { useArtifactFeedback } from "./use-artifact-feedback.ts"
import type { Versions } from "./use-versions.ts"

/** Into Edit, and between the page and its variations. */
export function viewerMoves({
  editor,
  page,
  versions,
  review,
  setCanvasMode,
  changes,
  delivery,
  feedback,
}: {
  editor: ReturnType<typeof useArtifactEditor>["editor"]
  page: ReturnType<typeof useArtifactEditor>["page"]
  versions: Versions
  review: ArtifactCommentReview
  setCanvasMode: (mode: CanvasMode | null) => void
  changes: ReturnType<typeof useArtifactChanges>
  delivery: ReturnType<typeof useEditDelivery>
  feedback: ReturnType<typeof useArtifactFeedback>
}) {
  const startEdit = () => {
    setCanvasMode(null)
    versions.reset()
    changes.dismiss()
    delivery.forget()
    feedback.setWords(null)
    editor?.start()
  }
  /** The page, or its variations beside it, while it is read and while it is edited. */
  const showView = (next: "page" | "variations") => {
    feedback.setWords(null)
    versions.reset()
    if (editor?.on) editor.setView(next)
    else setCanvasMode(next === "page" ? null : "design")
  }
  /** Edit ends and is told before something else stands in the page's place. */
  const after = (act: () => void) => {
    if (!editor?.on) return act()
    void editor.rest().then((ended) => ended && act())
  }
  return {
    startEdit,
    showView,
    showVersion: (version: number) => after(() => versions.show(version)),
    compareVersions: (from: number, to: number) =>
      after(() => {
        review.close()
        versions.compare(from, to)
      }),
    compareDefault: () =>
      after(() => {
        review.close()
        versions.compareDefault()
      }),
    /** The newer page that waited; what was written stays with the version it is about. */
    showWaiting: () =>
      after(() => {
        const { count } = feedback.comments
        const kept = count + feedback.selection.places.length > 0
        page.show()
        if (kept)
          toast.success("Comment kept", { description: `It stands on version ${versions.drawn}.` })
      }),
  }
}
