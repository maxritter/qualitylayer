// The state behind one preview: the card it opens, a Plan's retained picture and the page's layout.

import { type MouseEvent, type RefObject, useLayoutEffect, useRef, useState } from "react"
import type { ArtifactLayout } from "./ArtifactPageFrame.tsx"
import type { ArtifactHostValue } from "./artifact-host.tsx"
import { usePreviewPageLoad } from "./artifact-preview-hooks.ts"
import { frozenPlanReference, usePlanStill } from "./artifact-preview-still.ts"
import type { PreviewTarget } from "./artifact-preview-target.ts"

/** The card over the document, and the button that gets the focus back when it closes. */
export function usePreviewDialogControls(canAsk: boolean) {
  const returnFocus = useRef<HTMLElement | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [openAnnotating, setOpenAnnotating] = useState(false)
  const enlarge = (event: MouseEvent<HTMLButtonElement>) => {
    returnFocus.current = event.currentTarget
    setOpenAnnotating(false)
    setExpanded(true)
  }
  const startAnnotate = canAsk
    ? (event: MouseEvent<HTMLButtonElement>) => {
        returnFocus.current = event.currentTarget
        setOpenAnnotating(true)
        setExpanded(true)
      }
    : null
  const close = () => {
    setExpanded(false)
    setOpenAnnotating(false)
  }
  return { returnFocus, expanded, openAnnotating, enlarge, startAnnotate, close }
}

/** A Plan's retained picture: drawn again as the design changes, or the one a selection froze. */
export function usePlanPicture(
  host: ArtifactHostValue | null,
  reference: string | undefined,
  near: boolean,
) {
  const url = (reference && host?.planStill?.(reference)) || null
  const frozen = url !== null && reference !== undefined && frozenPlanReference(reference)
  const drawnUrl = url === null ? null : `${url}&draw=1&theme=${host?.theme ?? "light"}`
  const { available, dimensions, still } = usePlanStill(frozen ? url : drawnUrl, near)
  return { url, frozen, lost: frozen && !available, available, dimensions, still }
}

/** Where the page's parts are: what the last look at this page found, until its frame says it again. */
function usePreviewLayout(
  host: ArtifactHostValue | null,
  { file, identity, scope }: PreviewTarget,
  warmLayout: ArtifactLayout | undefined,
) {
  const [layout, setLayout] = useState<ArtifactLayout | null>(
    () => warmLayout ?? host?.cache?.shape(file) ?? null,
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new source page invalidates the previous page's crop coordinates
  useLayoutEffect(
    () => setLayout(host?.cache?.read(file)?.layout ?? host?.cache?.shape(file) ?? null),
    [file, identity, scope, host?.cache],
  )
  return [layout, setLayout] as const
}

/** The page a preview draws and where its parts are, once its frame has said so. */
export function usePreviewPage(args: {
  root: RefObject<HTMLElement | null>
  host: ArtifactHostValue | null
  target: PreviewTarget
  loader: ((file: string) => Promise<string>) | null
  expanded: boolean
  /** The page is read now: the preview is near or its card open, and no retained picture stands in. */
  wanted: boolean
}) {
  const { root, host, target, loader, expanded, wanted } = args
  const { file, identity, scope, artifact } = target
  const [reportedFor, setReportedFor] = useState<string | null>(null)
  const { currentHtml, error, warmLayout } = usePreviewPageLoad({
    near: wanted,
    expanded,
    file,
    identity,
    scope,
    artifact,
    hostVersion: host?.version,
    cache: host?.cache,
    loader,
    onLeaveViewport: () => setReportedFor(null),
  })
  const [layout, setLayout] = usePreviewLayout(host, target, warmLayout)
  const htmlText = currentHtml?.text ?? null
  const onLayout = (next: ArtifactLayout) => {
    if (root.current?.closest("[hidden]")) return
    setLayout(next)
    if (htmlText === null) return
    setReportedFor(htmlText)
    host?.cache?.layout(file, htmlText, next)
  }
  return {
    htmlText,
    error,
    layout,
    reported: htmlText !== null && reportedFor === htmlText,
    onLayout,
  }
}
