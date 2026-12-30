// One artifact page being looked at: its folder's page, its zoom and states, its marks, Edit on it, and the
// variations that can stand in its place. ArtifactPage.tsx draws it.

import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { shownArtifactRevision } from "../../core/artifact/review-revision.ts"
import { useRoute } from "../hooks.ts"
import { useArtifactChanges } from "./ArtifactChanges.tsx"
import type { ArtifactLayout, ArtifactMark, LocatedPlace } from "./ArtifactPageFrame.tsx"
import { useFolderPageState } from "./artifact-folder-page.ts"
import { useCanvasRoom } from "./artifact-page-hooks.ts"
import type { ArtifactPageProps } from "./artifact-page-props.ts"
import type { CanvasMode } from "./canvas/DesignCanvas.tsx"
import { pageKey } from "./edit/note-store.ts"
import { useArtifactEditor } from "./edit/use-artifact-editor.ts"
import type { EditComments } from "./edit/use-edit-comments.ts"
import { useEditDelivery } from "./edit/use-edit-delivery.ts"
import { useArtifactCommentReview } from "./use-artifact-comment-review.ts"
import { useArtifactFeedback } from "./use-artifact-feedback.ts"
import { useArtifactView } from "./use-artifact-view.ts"
import { useVariationCount } from "./use-variation-count.ts"
import { useVisitComparison } from "./use-visit-comparison.ts"

/** What the design canvas shows, for Export and Open in browser while it stands in the page's place. */
type CanvasTarget = { html: string; section?: string; state?: string; width: number }

/** Loading the page anew after its script failed; the failure of another version is forgotten. */
function useRuntimeError(html: string | null) {
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: corrected source or another page clears its previous runtime failure
  useEffect(() => setError(null), [html])
  const again = () => {
    setError(null)
    setReload((value) => value + 1)
  }
  return { error, setError, reload, again }
}

const queryOf = (route: ReturnType<typeof useRoute>[0]) =>
  route.view === "artifact" || route.view === "task" ? route.query : undefined

/** What the person may do with the page that is shown. */
function rightsOf(
  { readOnly = false, tell, onMark }: ArtifactPageProps,
  manager: ArtifactPageProps["manager"],
) {
  const canVary = Boolean(manager && !readOnly && !manager.readOnly)
  return {
    canVary,
    changeable: canVary && !manager?.fixed,
    // Where nobody changes the words here, Edit still takes comments for whoever can.
    commentable: !readOnly && tell !== undefined && onMark !== undefined,
  }
}

type Feedback = ReturnType<typeof useArtifactFeedback>
type OnSent = (places: ArtifactMark[]) => void

const NOWHERE = { scope: "task" as const, id: "" }
/** Which page is shown, as its comments are kept. */
const shownKey = ({ pageManager, shownFile }: ReturnType<typeof useFolderPageState>) =>
  pageKey(pageManager?.where ?? NOWHERE, shownFile)

/** Edit on the page that is shown, and how its changes and comments reach the agent. */
function useViewerEdit({
  tell,
  folder,
  rights,
  tellRef,
  comments,
  sent,
  onVariation,
}: {
  tell: ArtifactPageProps["tell"]
  folder: ReturnType<typeof useFolderPageState>
  rights: ReturnType<typeof rightsOf>
  tellRef: RefObject<((data: Record<string, unknown>) => void) | null>
  comments: RefObject<EditComments | null>
  sent: RefObject<OnSent>
  onVariation: () => void
}) {
  const shown = useRef<string>("")
  const waiting = () => comments.current?.now() ?? []
  const delivery = useEditDelivery({
    key: shownKey(folder),
    tell,
    page: () => ({
      file: folder.shownFile,
      html: shown.current,
      ...(folder.paged && !folder.onEntry && folder.current ? { page: folder.current.page } : {}),
    }),
    notes: waiting,
    onSent: (places) => sent.current(places),
    onVariation,
  })
  const { editor, page } = useArtifactEditor({
    manager: folder.pageManager,
    html: folder.pageHtml,
    failed: folder.pageError !== null,
    can: rights.changeable || rights.commentable,
    commentsOnly: !rights.changeable,
    comments: {
      settle: () => comments.current?.settle() ?? true,
      waiting: () => waiting().length > 0,
      discard: () => comments.current?.discard(),
    },
    deliver: delivery.deliver,
    tellRef,
  })
  shown.current = page.html ?? ""
  return { editor, page, delivery }
}

/** Everything that stands at a place of the page: comments that wait, sent ones, changes, received ones. */
function usePlacesOnPage(
  { comments, selection }: Feedback,
  changed: ReturnType<typeof useArtifactChanges>["pins"],
  related: ReturnType<typeof useArtifactCommentReview>["places"],
  received: NonNullable<ArtifactPageProps["received"]>["places"] | undefined,
) {
  const { pins: waiting, places: own } = comments
  const pins = useMemo(
    () => [...waiting, ...selection.pins, ...changed],
    [waiting, selection.pins, changed],
  )
  const [located, setLocated] = useState<readonly LocatedPlace[]>([])
  const places = useMemo(() => [...own, ...related, ...(received ?? [])], [own, related, received])
  const onLocated = (found: LocatedPlace[]) => {
    comments.onLocated(found)
    setLocated(found)
  }
  return { pins, located, places, onLocated }
}

/** Into Edit, and between the page and its variations. */
function viewerMoves({
  editor,
  setCanvasMode,
  setManaging,
  changes,
  delivery,
  feedback,
}: {
  editor: ReturnType<typeof useArtifactEditor>["editor"]
  setCanvasMode: (mode: CanvasMode | null) => void
  setManaging: (on: boolean) => void
  changes: ReturnType<typeof useArtifactChanges>
  delivery: ReturnType<typeof useEditDelivery>
  feedback: Feedback
}) {
  const startEdit = () => {
    setCanvasMode(null)
    setManaging(false)
    changes.dismiss()
    delivery.forget()
    feedback.setWords(null)
    editor?.start()
  }
  /** The page, or its variations beside it, while it is read and while it is edited. */
  const showView = (next: "page" | "variations") => {
    feedback.setWords(null)
    if (next === "variations") setManaging(false)
    if (editor?.on) editor.setView(next)
    else setCanvasMode(next === "page" ? null : "design")
  }
  return { startEdit, showView }
}

/** When the two panels would cover the page, the one just requested takes the other's place. */
function useReviewPanel(
  props: ArtifactPageProps,
  review: ReturnType<typeof useArtifactCommentReview>,
  canvas: RefObject<HTMLElement | null>,
) {
  const panel = props.fullScreen ? undefined : (props.taskPanel ?? props.panel)
  const restore = useRef(false)
  const wasOpen = useRef(false)
  useLayoutEffect(() => {
    if (!review.open && restore.current) {
      restore.current = false
      if (panel && !panel.open) panel.onToggle()
    }
    const width = canvas.current?.closest(".ar-work")?.clientWidth
    if (review.open && panel?.open && width && width < 940) {
      if (!wasOpen.current) {
        restore.current = true
        panel.onToggle()
      } else {
        restore.current = false
        review.close()
      }
    }
    wasOpen.current = review.open
  })
}

export function useArtifactViewer(props: ArtifactPageProps) {
  const { artifact, manager, readOnly = false, fullScreen, tell } = props
  const [route] = useRoute()
  const viewQuery = queryOf(route)
  const [overview, setOverview] = useState(false)
  const [canvasMode, setCanvasMode] = useState<CanvasMode | null>(null)
  const [target, setTarget] = useState<CanvasTarget>()
  const [managing, setManaging] = useState(false)
  const [layout, setLayout] = useState<ArtifactLayout | null>(null)
  const canvas = useRef<HTMLElement | null>(null)
  const ownButton = useRef<HTMLButtonElement | null>(null)
  const menuButton = props.menuButton ?? ownButton
  const tellRef = useRef<((data: Record<string, unknown>) => void) | null>(null)
  const folder = useFolderPageState({
    artifact,
    html: props.html,
    error: props.error ?? null,
    initialPage: props.initialPage,
    viewQuery,
    loadPage: props.loadPage,
    onRetry: props.onRetry,
    onPageChange: props.onPageChange,
    manager,
    onResetLayout: useCallback(() => setLayout(null), []),
  })
  const { pageManager } = folder
  const rights = rightsOf(props, pageManager)
  const { canVary, changeable } = rights
  const comments = useRef<EditComments | null>(null)
  const sent = useRef<OnSent>(() => undefined)
  const { editor, page, delivery } = useViewerEdit({
    tell,
    folder,
    rights,
    tellRef,
    comments,
    sent,
    onVariation: () => setCanvasMode("design"),
  })
  const editing = editor?.on === true
  const inCanvas = canvasMode !== null || editor?.view === "variations"
  const room = useCanvasRoom({ canvas, overview, inCanvas, fullScreen })
  const view = useArtifactView({
    canvas,
    folder,
    html: page.html,
    artifact,
    section: props.section,
    viewQuery,
    room,
    layout,
    setLayout,
  })
  const changes = useArtifactChanges({
    file: folder.shownFile,
    html: page.html,
    manager: pageManager,
    isOwn: page.isOwn,
  })
  const runtime = useRuntimeError(page.html)
  const feedback = useArtifactFeedback({
    folder,
    html: page.html,
    tellRef,
    onMark: readOnly ? undefined : props.onMark,
    onUnmark: props.onUnmark,
    editing,
    page: shownKey(folder),
    // Saving a hand edit updates page.html, but the same frame and file picker are still open.
    // Only a replacement drawing should settle the draft against the previous revision.
    drawn: JSON.stringify([
      folder.shownFile,
      view.shownState,
      view.viewport,
      editing && shownArtifactRevision(page.drawn),
      page.n,
    ]),
    reload: runtime.reload,
    showVariations:
      changeable && canvasMode === null
        ? () => {
            // A comment is only on its way once Done sends it: the variations open then.
            if (!editing) setCanvasMode("design")
          }
        : undefined,
    onChoose: changes.dismiss,
  })
  comments.current = feedback.comments
  sent.current = feedback.selection.sent
  const latest = shownArtifactRevision(page.html)
  const active = !editing && !inCanvas && !overview && !managing
  const comparison = useVisitComparison(pageManager, page.html, active && !!latest)
  const review = useArtifactCommentReview({
    manager: latest && artifact ? manager : undefined,
    page: folder.paged ? folder.current?.page : undefined,
    pages: folder.pages,
    active,
    readOnly,
    latest,
    onPage: folder.switchPage,
    onAnchor: (x, y) => {
      const box = canvas.current
      if (!box) return
      view.fragment.current = null
      box.scrollTo({
        left: x * view.scale - box.clientWidth / 2,
        top: y * view.scale - box.clientHeight / 3,
      })
    },
  })
  useReviewPanel(props, review, canvas)
  const marks = usePlacesOnPage(feedback, changes.pins, review.places, props.received?.places)
  const moves = viewerMoves({ editor, setCanvasMode, setManaging, changes, delivery, feedback })
  const variations = useVariationCount(canVary ? pageManager : undefined, page.html)
  return {
    ...{ viewQuery, overview, setOverview, canvasMode, setCanvasMode, target, setTarget },
    ...{ managing, setManaging, layout, setLayout, canvas, menuButton, tellRef, folder, canVary },
    ...{
      editor,
      page,
      inCanvas,
      view,
      changes,
      runtime,
      feedback,
      ...marks,
      comparison,
      review,
      variations,
      delivery,
      ...moves,
      commentsOnly: !changeable,
    },
  }
}

export type ArtifactViewer = ReturnType<typeof useArtifactViewer>
