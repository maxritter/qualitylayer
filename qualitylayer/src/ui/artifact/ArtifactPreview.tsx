// Whole-page previews fit the reading column; a named section fits its width and height, never
// below 0.6, and otherwise shows its focus area. ArtifactHost supplies the authorized page read and
// the full-size destination; the card opens from the preview and carries Open full size. Without a
// host, a caller can supply its own read while the card remains local to this document.
// A preview reads and draws its page only near the viewport, and keeps its height before and after.

import { CircleAlertIcon } from "lucide-react"
import {
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
  useContext,
  useRef,
  useState,
} from "react"
import { createPortal } from "react-dom"
import type { Artifact } from "../../core/artifact/format.ts"
import { agoPhrase } from "../hooks.ts"
import { useActionSlot } from "../kit/action-slot.ts"
import { ArtifactPreviewBody, PlanPinnedEvidence } from "./ArtifactPreviewBody.tsx"
import { ArtifactPreviewDialog } from "./ArtifactPreviewDialog.tsx"
import { ArtifactHost, type ArtifactHostValue } from "./artifact-host.tsx"
import { useNearViewport, useViewportRoom } from "./artifact-preview-hooks.ts"
import {
  fitToInk,
  focusResolvedMark,
  resolvePreviewMetrics,
  sizeWithPicture,
} from "./artifact-preview-metrics.ts"
import {
  type ArtifactPreviewProps,
  previewLoaderOf,
  previewOpenAction,
  resolvePreviewTarget,
} from "./artifact-preview-target.ts"
import { PreviewActions, PreviewHeader, UpdatedAgo } from "./PreviewControls.tsx"
import { usePlanPicture, usePreviewDialogControls, usePreviewPage } from "./use-preview-parts.ts"

export {
  ArtifactHostProvider,
  type ArtifactHostValue,
  useArtifactTitle,
  useArtifactTitleLookup,
} from "./artifact-host.tsx"
export { type ArtifactPreviewProps, artifactFileOf } from "./artifact-preview-target.ts"
export { fitToInk }

function previewMetaItems(
  referenceScope: string | undefined,
  artifact: Artifact | null,
): ReactNode[] {
  const items: ReactNode[] = []
  if (referenceScope === "project") items.push("Live project artifact")
  if (artifact !== null && artifact.updated > 0) {
    items.push(<UpdatedAgo key="updated" ago={agoPhrase(artifact.updated)} />)
  }
  if (artifact !== null && artifact.comments > 0) {
    items.push(`${artifact.comments} ${artifact.comments === 1 ? "comment" : "comments"}`)
  }
  return items
}

function PreviewSlotHeader({
  slot,
  name,
  title,
  meta,
  toCard,
  toAnnotate,
  cardDisabled,
}: {
  slot: ReturnType<typeof useActionSlot>
  name: string
  title: string | undefined
  meta: ReactNode[]
  toCard: ((event: MouseEvent<HTMLButtonElement>) => void) | null
  toAnnotate: ((event: MouseEvent<HTMLButtonElement>) => void) | null
  cardDisabled: boolean
}) {
  if (slot === null) {
    return (
      <PreviewHeader
        name={name}
        meta={meta}
        onCard={toCard}
        onAnnotate={toAnnotate}
        cardDisabled={cardDisabled}
      />
    )
  }
  if (!slot.shown || slot.element === null) return null
  return createPortal(
    <PreviewActions
      name={title ?? name}
      meta={meta}
      onCard={toCard}
      onAnnotate={toAnnotate}
      cardDisabled={cardDisabled}
    />,
    slot.element,
  )
}

function PreviewFailedNotice({ error, hasOpen }: { error: string; hasOpen: boolean }) {
  return (
    <p className="dg-prv-failed" role="status" title={error}>
      <CircleAlertIcon className="shrink-0" size={14} aria-hidden="true" />
      Preview unavailable{hasOpen ? " · Open in card" : ""}
      <span className="sr-only">. </span>
      <span className="sr-only">{error}</span>
    </p>
  )
}

function previewCardAction(
  error: string | null,
  enlarge: (event: MouseEvent<HTMLButtonElement>) => void,
  open: (() => void) | null,
): ((event: MouseEvent<HTMLButtonElement>) => void) | null {
  if (error === null) return enlarge
  return open === null ? null : () => open()
}

/** What is on the page already, from the retained picture or from the page drawn here. */
function previewShows(args: {
  picture: ReturnType<typeof usePlanPicture>
  section: string | undefined
  htmlText: string | null
  reported: boolean
  focused: boolean
}) {
  const { picture, section, htmlText, reported, focused } = args
  if (picture.available)
    return {
      drawn: picture.still !== undefined && picture.dimensions !== undefined,
      whole: true,
      scrollable: true,
    }
  const read = htmlText !== null
  return {
    drawn: read && (!section || reported),
    whole: read && (!section || focused),
    scrollable: !section,
  }
}

type PreviewCardProps = Pick<
  ComponentProps<typeof ArtifactPreviewDialog>,
  | "error"
  | "name"
  | "file"
  | "width"
  | "layout"
  | "section"
  | "screens"
  | "loadScreenHtml"
  | "onOpen"
> & {
  dialog: ReturnType<typeof usePreviewDialogControls>
  host: ArtifactHostValue | null
  html: string | null
}

/** The page in a card over the document, with what its host adds: the theme and Annotate. */
function PreviewCard({ dialog, host, html, ...page }: PreviewCardProps) {
  return (
    <ArtifactPreviewDialog
      {...page}
      open={dialog.expanded}
      close={dialog.close}
      html={html ?? ""}
      theme={host?.theme}
      ask={host?.ask ?? null}
      initialAnnotate={dialog.openAnnotating}
      returnFocus={dialog.returnFocus}
    />
  )
}

function previewError(lost: boolean, available: boolean, loadError: string | null): string | null {
  if (lost) return "The saved design is unavailable. Reopen the artifact to review it."
  return available ? null : loadError
}

export function ArtifactPreview(props: ArtifactPreviewProps) {
  const { task, onOpen, load, title } = props
  const host = useContext(ArtifactHost)
  const slot = useActionSlot()
  const target = resolvePreviewTarget(props, host)
  const { path, reference, section, file, artifact } = target
  const [atEnd, setAtEnd] = useState(false)
  const root = useRef<HTMLDivElement | null>(null)
  const near = useNearViewport(root)
  const viewport = useRef<HTMLDivElement | null>(null)
  const room = useViewportRoom(viewport)
  const picture = usePlanPicture(host, props.planReference, near)
  const dialog = usePreviewDialogControls(Boolean(host?.ask))
  const { expanded, enlarge } = dialog
  const loader = previewLoaderOf(host, task, load)
  const page = usePreviewPage({
    root,
    host,
    target,
    loader,
    expanded,
    wanted: !picture.lost && (expanded || (near && !picture.available)),
  })
  const { htmlText, layout, reported } = page
  const error = previewError(picture.lost, picture.available, page.error)
  const metrics = resolvePreviewMetrics({
    section,
    layout,
    reported,
    artifact,
    title,
    htmlText: htmlText ?? undefined,
    path,
    room,
  })
  const { focused, name, width } = metrics
  const sized = sizeWithPicture(metrics.sized, picture, room || width)
  const shows = previewShows({ picture, section, htmlText, reported, focused: focused !== null })
  const open = previewOpenAction({
    onOpen,
    host,
    artifact,
    referenceScope: reference?.scope,
    file,
    section,
  })
  const canEnlarge = error === null && shows.whole

  return (
    <div
      ref={root}
      className="dg-prv"
      data-testid="artifact-preview"
      data-file={file}
      data-focus-section={section}
      data-focus-resolved={focusResolvedMark(section, focused !== null, picture)}
      data-mode={error !== null ? "failed" : sized.mode}
    >
      <PreviewSlotHeader
        slot={slot}
        name={name}
        title={title}
        meta={previewMetaItems(reference?.scope, artifact)}
        toCard={previewCardAction(error, enlarge, open)}
        toAnnotate={error === null ? dialog.startAnnotate : null}
        cardDisabled={error === null && !canEnlarge}
      />
      {error !== null ? (
        <PreviewFailedNotice error={error} hasOpen={open !== null} />
      ) : (
        <ArtifactPreviewBody
          viewport={viewport}
          name={name}
          section={section}
          width={width}
          layout={layout}
          sized={sized}
          scrolls={shows.scrollable && sized.pictureHeight > sized.shownHeight + 1}
          atEnd={atEnd}
          onAtEnd={setAtEnd}
          canEnlarge={canEnlarge}
          onEnlarge={enlarge}
          near={near}
          htmlText={picture.available ? null : htmlText}
          drawn={near && shows.drawn}
          sectionProblem={picture.available ? null : metrics.sectionProblem}
          theme={host?.theme}
          onLayout={page.onLayout}
          still={picture.still}
        />
      )}
      {picture.frozen && near && picture.available ? (
        <PlanPinnedEvidence url={picture.url} />
      ) : null}
      {expanded && (!page.error || picture.available) ? (
        <PreviewCard
          dialog={dialog}
          host={host}
          html={page.error ? null : htmlText}
          error={page.error}
          name={name}
          file={file}
          width={width}
          layout={layout}
          section={section}
          screens={props.screens}
          loadScreenHtml={loader}
          onOpen={open}
        />
      ) : null}
    </div>
  )
}
