import { createElement, useMemo, useRef, useState } from "react"
import { type ArtifactPageInfo, folderArtifactOf } from "../../core/artifact/format.ts"
import type { CommentThread } from "../../interaction/contracts.ts"
import { isPlaceOf, placesOf } from "../steps/stop/page-comments.ts"
import { ArtifactCommentPins } from "./ArtifactCommentsPanel.tsx"
import type { LocatedPlace } from "./ArtifactPageFrame.tsx"
import type { ArtifactManager } from "./artifact-manager.ts"
import { artifactReviewKey, useArtifactReviewRequests } from "./use-artifact-review-requests.ts"

const pageOf = (thread: CommentThread) => folderArtifactOf(thread.doc)?.page

type Options = {
  manager: ArtifactManager | undefined
  page: string | undefined
  pages: readonly ArtifactPageInfo[]
  active: boolean
  readOnly: boolean
  latest: string | undefined
  onPage(file: string): void
  onAnchor(x: number, y: number): void
}

type At = { id: string; page: string | undefined }

function nextComment(threads: readonly CommentThread[], id: string | undefined, direction: 1 | -1) {
  const index = threads.findIndex((thread) => thread.id === id)
  const start = index < 0 && direction < 0 ? 0 : index
  return threads[(start + threads.length + direction) % threads.length]
}

function positionOf(located: readonly LocatedPlace[], id: string) {
  for (const place of located) {
    if (place.how === "gone" || place.hidden) continue
    if (isPlaceOf(place.key, id)) return place.box
  }
}

function useCommentNavigation(
  threads: readonly CommentThread[],
  outstanding: readonly CommentThread[],
  { page, pages, onPage, onAnchor }: Pick<Options, "page" | "pages" | "onPage" | "onAnchor">,
) {
  const [selected, setSelected] = useState<At>()
  const cursor = useRef<At | null>(null)
  const chosen =
    threads.find((thread) => thread.id === selected?.id) ?? outstanding[0] ?? threads[0]
  const visit = (thread: CommentThread, move = true) => {
    const target = pageOf(thread)
    // A repeat visit to the same pin must also trigger reveal after the person scrolled away.
    const destination = { id: thread.id, page: target }
    cursor.current = move ? destination : null
    setSelected(destination)
    if (!move || target === page) return
    const matching = pages.find((item) => item.page === target)
    if (matching) onPage(matching.file)
  }
  const step = (direction: 1 | -1) => {
    const next = nextComment(outstanding, chosen?.id, direction)
    if (next) visit(next)
  }
  const reveal = (located: readonly LocatedPlace[]) => {
    const move = cursor.current
    if (!move || move.page !== page) return
    const found = positionOf(located, move.id)
    if (!found) return
    cursor.current = null
    onAnchor(found.x, found.y)
  }
  return { selected: chosen?.id, visit, step, reveal }
}

export function useArtifactCommentReview({
  manager,
  active,
  readOnly,
  latest,
  ...layout
}: Options) {
  const { pages } = layout
  const page = layout.page ?? folderArtifactOf(manager?.file ?? "")?.page
  const key = artifactReviewKey(manager)
  const button = useRef<HTMLButtonElement>(null)
  const [openKey, setOpen] = useState<string | null>(null)
  const requests = useArtifactReviewRequests(manager, readOnly, active && openKey === key, active)
  const available = active && requests.available
  const open = available && openKey === key
  const { threads } = requests
  const outstanding = useMemo(() => threads.filter(({ state }) => state === "open"), [threads])
  const navigation = useCommentNavigation(threads, outstanding, { ...layout, page })
  const places = useMemo(
    () =>
      open
        ? placesOf(
            outstanding
              .filter((thread) => pageOf(thread) === page)
              .flatMap((thread) => thread.comments.slice(0, 1)),
          )
        : [],
    [open, page, outstanding],
  )
  const close = () => {
    setOpen(null)
    button.current?.focus({ preventScroll: true })
  }
  return {
    ...requests,
    latest,
    ...navigation,
    available,
    button,
    open,
    places,
    close,
    page,
    toggle: () => (open ? close() : setOpen(key)),
    state: (thread: CommentThread, next: boolean) => {
      navigation.visit(thread, false)
      return requests.state(thread, next)
    },
    /** Those nobody answered yet. */
    count: outstanding.filter(({ comments: [root] }) => {
      const response = root?.artifactResponse
      return !response || response.reopened
    }).length,
    stepping: outstanding.length,
    pageExists: (name: string) => name === page || pages.some((item) => item.page === name),
    key: (pressed: string): boolean => {
      if (!open || !["j", "k"].includes(pressed.toLowerCase())) return false
      navigation.step(pressed.toLowerCase() === "j" ? 1 : -1)
      return true
    },
    draw: (located: readonly LocatedPlace[], scale: number) =>
      open &&
      createElement(ArtifactCommentPins, {
        threads,
        page,
        latest,
        located,
        scale,
        selected: navigation.selected,
        onPick: (thread) => navigation.visit(thread, false),
        reveal: () => navigation.reveal(located),
      }),
  }
}

export type ArtifactCommentReview = ReturnType<typeof useArtifactCommentReview>
