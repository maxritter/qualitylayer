// The page the agent drew for a stop, at its full length in the task's own scroller: no box and no
// second scrollbar. Annotate or selected words open the quick field on the spot.

import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { ArtifactWhere } from "../../api.ts"
import { FeedbackHint, SelectionChip } from "../../artifact/ArtifactFeedback.tsx"
import {
  type ArtifactColumn,
  type ArtifactLayout,
  type ArtifactMark,
  ArtifactPageFrame,
  type ArtifactPinOverlay,
  type ArtifactPlace,
  type LocatedPlace,
} from "../../artifact/ArtifactPageFrame.tsx"
import type { ArtifactHostValue } from "../../artifact/ArtifactPreview.tsx"
import { useViewportRoom } from "../../artifact/artifact-preview-hooks.ts"
import { type PageEditor, usePageEditor } from "../../artifact/edit/use-page-editor.ts"
import { PREVIEW_SURFACE, previewDelivery } from "../../artifact/use-preview-ask.ts"
import { LoadingState } from "../../kit/LoadingState.tsx"
import { QuickAskHost } from "../../quick-ask/QuickAsk.tsx"
import type { EditTold } from "./edit-told.ts"
import { type PageJumps, pageJumps, readAt, scrollerOf } from "./page-jumps.ts"
import { inAppLook, PAGE_BLEED, usePageLook } from "./page-look.ts"
import { useBlankPage } from "./use-blank-page.ts"
import { type DrawnVersion, useDrawnPage } from "./use-drawn-page.ts"
import { type KeepComment, usePageAsk } from "./use-page-ask.ts"
import { useVersionLayouts } from "./use-version-layouts.ts"

/** Scrolled this far past the top of the page, the person reads and nothing moves by itself. */
const READING_FROM = 48
/** Room for a page whose length is not known yet. */
const UNKNOWN_LENGTH = 640

/** What the frame above the page can do with it: jump to a heading, switch Annotate. */
export type DrawnPageHandle = PageJumps & {
  annotate: { on: boolean; toggle: () => void } | null
  /** Edit on the page; null where the page is not the person's to change any more. */
  editor: PageEditor | null
  /** The person changed the page beside it (its source, a variation): shows it as it is now. */
  refresh: () => void
  /** The version on the screen: what Copy and Export beside the title work on. */
  html: string | undefined
  layout: ArtifactLayout | null
  /** Where the page's content stands in the App's column, for the rows that go on under it. */
  column: ArtifactColumn | null
  /** A version drawn since the person began to read. */
  newer: (() => void) | null
  /** Nothing of the page could be read, or it shows nothing: reads it again. */
  failed: (() => void) | null
}

/** The words selected on the page. Their chip stands where they were: once they scroll away, it goes. */
function useSelectedWords(box: RefObject<HTMLDivElement | null>) {
  const state = useState<ArtifactMark | null>(null)
  const [selection, setSelection] = state
  useEffect(() => {
    if (selection === null) return
    const scroller = scrollerOf(box.current)
    const clear = () => setSelection(null)
    scroller?.addEventListener("scroll", clear, { once: true, passive: true })
    return () => scroller?.removeEventListener("scroll", clear)
  }, [selection, box])
  return state
}

/** What is typed on the page goes to its source; Annotate rests meanwhile. */
function useStopEditor({
  task,
  file,
  html,
  edit,
  ask,
  adopt,
}: {
  task: string
  file: string
  html: string | undefined
  /** Absent where nobody changes the page any more. */
  edit: EditTold | undefined
  ask: ReturnType<typeof usePageAsk>
  adopt: (html: string, redraw: boolean) => void
}): PageEditor | null {
  const where = useMemo<ArtifactWhere>(() => ({ scope: "task", id: task }), [task])
  const { tellRef, setArmed } = ask
  const tell = useCallback((data: Record<string, unknown>) => tellRef.current?.(data), [tellRef])
  const can = edit !== undefined && html !== undefined
  const editor = usePageEditor({ where, file, html, can, tell, onPage: adopt, deliver: edit })
  if (!can && !editor.on) return null
  return {
    ...editor,
    start: () => {
      setArmed(false)
      editor.start()
    },
  }
}

/** While Annotate is on, how to choose a place; for selected words, the way to comment on them. */
function AskHere({
  ask,
  selection,
  clear,
}: {
  ask: ReturnType<typeof usePageAsk>
  selection: ArtifactMark | null
  clear: () => void
}) {
  const { onMark } = ask
  if (ask.armed)
    return (
      <FeedbackHint places={ask.places} adding={ask.adding} onCancel={() => ask.handleEscape()} />
    )
  if (selection === null || onMark === undefined) return null
  return (
    <SelectionChip
      selection={selection}
      onMark={(words) => {
        clear()
        onMark(words)
      }}
    />
  )
}

const annotateOf = (ask: ReturnType<typeof usePageAsk>, shown: DrawnVersion | null) =>
  ask.canAsk && shown !== null ? { on: ask.armed, toggle: () => ask.setArmed(!ask.armed) } : null

/** What the tools beside the title show of Edit, a fixed number of values. */
const editorSays = (editor: PageEditor | null) => [
  editor?.on,
  editor?.view,
  editor?.chosen,
  editor?.canUndo,
  editor?.canRedo,
  editor?.changes,
  editor?.finishing,
]

/** Before the page is there. */
function Opening({ error, retry }: { error: string | null; retry: () => void }) {
  return (
    <LoadingState
      kind="artifact"
      what="Opening the page"
      {...(error === null
        ? {}
        : {
            error: new Error(error),
            failedTitle: "This page didn't open",
            onRetry: retry,
          })}
    />
  )
}

/** The page's own column as it stands in the App's: the frame reaches past it on both sides. */
const inApp = (column: ArtifactColumn | null) =>
  column && { ...column, left: Math.max(0, column.left - PAGE_BLEED) }

const lengthOf = (layout: ArtifactLayout | null, { cache }: ArtifactHostValue, file: string) =>
  layout?.height ?? cache?.shape(file)?.height ?? UNKNOWN_LENGTH

/** The field a mark on the page opens. */
function AskField({ ask, file }: { ask: ArtifactHostValue["ask"]; file: string }) {
  if (!ask) return null
  return (
    <QuickAskHost
      task={ask.task}
      agentName={ask.agentName}
      surface={PREVIEW_SURFACE}
      deliver={previewDelivery(ask, () => file)}
    />
  )
}

type FrameProps = Parameters<typeof ArtifactPageFrame>[0]

/** One version of the page. Only the one in front hears the person; another is laid out behind it. */
function VersionFrame({
  version,
  front,
  worn,
  own,
  ...frame
}: Pick<FrameProps, "title" | "width" | "height" | "theme" | "onLayout"> & {
  version: DrawnVersion
  front: boolean
  worn: NonNullable<ReturnType<typeof usePageLook>>
  own: Partial<FrameProps>
}) {
  return (
    <div className="stop-frame" data-behind={!front || undefined} aria-hidden={!front || undefined}>
      <ArtifactPageFrame
        {...frame}
        html={inAppLook(version.drawn ?? version.html, worn.first)}
        look={worn.look}
        scale={1}
        full
        multi
        select
        {...(front ? own : {})}
      />
    </div>
  )
}

/** The page, with its next version behind it. Out of sight while its document stands in for it. */
function Versions({
  shown,
  next,
  layouts,
  attempt,
  blank,
  ...frame
}: Pick<FrameProps, "title" | "width" | "height" | "theme"> & {
  shown: DrawnVersion | null
  next: DrawnVersion | null
  layouts: ReturnType<typeof useVersionLayouts>["layouts"]
  attempt: number
  blank: boolean
  worn: NonNullable<ReturnType<typeof usePageLook>>
  laidOut: (version: DrawnVersion, said: ArtifactLayout) => void
  own: (version: DrawnVersion) => Partial<FrameProps>
}) {
  const { height, laidOut, own, ...each } = frame
  const versions = [shown, next].filter((version) => version !== null)
  if (versions.length === 0) return null
  return (
    <div className="stop-frames" data-blank={blank || undefined} style={{ height }}>
      {versions.map((version) => (
        <VersionFrame
          key={`${version.n}:${attempt}`}
          {...each}
          version={version}
          front={version === shown}
          height={layouts[version.n]?.height ?? height}
          onLayout={(said) => laidOut(version, said)}
          own={own(version)}
        />
      ))}
    </div>
  )
}

export function DrawnPage({
  task,
  host,
  file,
  title,
  signal,
  aside,
  edit,
  written,
  code,
  keep,
  places,
  pins: savedPins,
  onLocated,
  handleRef,
  onHandle,
  onSeen,
}: {
  task: string
  host: ArtifactHostValue
  file: string
  title: string
  signal: string
  /** Its variations stand in its place. */
  aside: boolean
  /** The person may change the page here: how its agent hears of it. */
  edit: EditTold | undefined
  /** The same content stands under this as a document, so a page that did not open says nothing here. */
  written: boolean
  /** The files the page names whose parts open the code. */
  code: { files: readonly string[]; open: (path: string) => void }
  keep?: KeepComment | undefined
  /** The saved comments to find on the page, and their pins once found. */
  places: readonly ArtifactPlace[]
  pins: readonly ArtifactPinOverlay[]
  onLocated: (places: LocatedPlace[]) => void
  handleRef: RefObject<DrawnPageHandle | null>
  /** Told when what the handle offers changed. */
  onHandle: () => void
  /** Told which version stands on the screen, each time another one does. */
  onSeen: (version: string | undefined) => void
}) {
  const box = useRef<HTMLDivElement | null>(null)
  const width = useViewportRoom(box)
  const worn = usePageLook(box)
  const [column, setColumn] = useState<ArtifactColumn | null>(null)
  const writing = useRef(false)
  const page = useDrawnPage({
    host,
    file,
    signal,
    isReading: () => writing.current || (readAt(box.current)?.y ?? 0) > READING_FROM,
  })
  const { shown, next, newer, promote, showNewer } = page
  const html = shown?.html
  const blank = useBlankPage(shown, page.retry, onSeen)
  const ask = usePageAsk({
    ask: host.ask ?? undefined,
    keep,
    file,
    title,
    html: html ?? "",
  })
  const editor = useStopEditor({
    task,
    file,
    html: blank.retry === null ? html : undefined,
    edit,
    ask,
    adopt: page.adopt,
  })
  writing.current = ask.armed || ask.places > 0 || editor?.on === true
  const [selection, setSelection] = useSelectedWords(box)
  const pins = useMemo(() => [...savedPins, ...ask.pins], [ask.pins, savedPins])
  const { layout, layouts, laidOut } = useVersionLayouts({
    box,
    cache: host.cache,
    shown,
    next,
    onSwap: (n) => {
      setSelection(null)
      promote(n)
    },
  })

  const unread = shown === null && page.error !== null
  const failed = unread ? page.retry : blank.retry
  handleRef.current = {
    ...pageJumps(box, layout, (data) => ask.tellRef.current?.(data)),
    failed,
    annotate: annotateOf(ask, blank.retry === null ? shown : null),
    editor,
    refresh: () => {
      host.load(file).then(
        (now) => page.adopt(now, true),
        () => undefined,
      )
    },
    html,
    layout,
    column: inApp(column),
    newer: newer === null ? null : showNewer,
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: these are what the handle offers
  useEffect(onHandle, [
    ask.armed,
    ask.canAsk,
    layout,
    newer,
    column,
    failed,
    html,
    ...editorSays(editor),
  ])

  const height = lengthOf(layout, host, file)
  const own = (version: DrawnVersion): Partial<FrameProps> => ({
    blank: written ? "none" : "card",
    onTrouble: (trouble) => blank.onTrouble(version, trouble),
    onAsk: ask.onMark,
    armed: ask.armed,
    tellRef: ask.tellRef,
    edit: editor?.frame,
    onEdit: editor?.onSaid,
    pins,
    places,
    onLocated,
    onColumn: setColumn,
    code: code.files,
    onCode: code.open,
    onSelection: setSelection,
    onKey: (key) => key === "Escape" && writing.current && ask.handleEscape(),
    ...(ask.onMark !== undefined ? { onMark: ask.onMark } : {}),
  })
  return (
    <div
      className="stop-drawn"
      ref={box}
      data-testid="stop-page"
      data-armed={ask.armed || undefined}
      hidden={aside}
    >
      {editor?.on ? null : (
        <AskHere ask={ask} selection={selection} clear={() => setSelection(null)} />
      )}
      {shown === null && !(written && failed !== null) ? (
        <Opening error={page.error} retry={page.retry} />
      ) : null}
      {width > 0 && worn !== null ? (
        <Versions
          shown={shown}
          next={next}
          layouts={layouts}
          attempt={blank.attempt}
          blank={written && blank.retry !== null}
          worn={worn}
          title={title}
          width={width + 2 * PAGE_BLEED}
          height={height}
          theme={host.theme}
          laidOut={laidOut}
          own={own}
        />
      ) : null}
      <AskField ask={host.ask} file={file} />
    </div>
  )
}
