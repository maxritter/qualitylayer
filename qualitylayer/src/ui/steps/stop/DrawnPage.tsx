// The page the agent drew for a stop, at its full length in the task's own scroller: no box and no
// second scrollbar. Selected words, or while it is edited any place on it, open the quick field there.

import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import type { ArtifactWhere } from "../../api.ts"
import { SelectionChip } from "../../artifact/ArtifactFeedback.tsx"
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
import { scrollAsAsked } from "../../artifact/artifact-page-keys.ts"
import { useViewportRoom } from "../../artifact/artifact-preview-hooks.ts"
import { pageKey } from "../../artifact/edit/note-store.ts"
import { SpotTools } from "../../artifact/edit/SpotTools.tsx"
import { type PageEditor, usePageEditor } from "../../artifact/edit/use-page-editor.ts"
import { useReceived } from "../../artifact/ReceivedPins.tsx"
import { PREVIEW_SURFACE, previewDelivery } from "../../artifact/use-preview-ask.ts"
import { LoadingState } from "../../kit/LoadingState.tsx"
import { QuickAskHost } from "../../quick-ask/QuickAsk.tsx"
import type { EditTold } from "./edit-told.ts"
import { type PageJumps, pageJumps, readAt, scrollerOf } from "./page-jumps.ts"
import { inAppLook, PAGE_BLEED, usePageLook } from "./page-look.ts"
import type { DrawnVersion } from "./page-versions.ts"
import { useBlankPage } from "./use-blank-page.ts"
import { useDrawnPage } from "./use-drawn-page.ts"
import { type KeepComment, usePageAsk } from "./use-page-ask.ts"
import { type StopNotes, useStopNotes } from "./use-stop-notes.ts"
import { useVersionLayouts } from "./use-version-layouts.ts"

/** Scrolled this far past the top of the page, the person reads and nothing moves by itself. */
const READING_FROM = 48
/** Room for a page whose length is not known yet. */
const UNKNOWN_LENGTH = 640

/** What the bars above the page can do with it: jump to a heading, edit it. */
export type DrawnPageHandle = PageJumps & {
  /** Edit on the page; null where the page is not the person's to change any more. */
  editor: PageEditor | null
  /** The comments that wait for Done. */
  notes: number
  /** Done sent them, and they wait in the App for the agent. */
  queued: boolean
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

/** What is typed on the page goes to its source; the comments made meanwhile end with it. */
function useStopEditor({
  task,
  file,
  html,
  notes,
  tell,
  page,
}: {
  task: string
  file: string
  html: string | undefined
  notes: StopNotes
  tell: (data: Record<string, unknown>) => void
  page: Pick<
    ReturnType<typeof useDrawnPage>,
    "shown" | "changing" | "adopt" | "unsaved" | "retry" | "settled" | "newer" | "showNewer"
  >
}): PageEditor | null {
  const where = useMemo<ArtifactWhere>(() => ({ scope: "task", id: task }), [task])
  const { deliver, comments } = notes
  const can = deliver !== undefined && html !== undefined
  const editor = usePageEditor({
    ...{ where, file, html, can, tell, deliver, comments },
    ...{
      onSend: page.changing,
      onPage: page.adopt,
      onLost: page.unsaved,
      frameNow: () => page.shown?.n,
    },
  })
  // Edit begins once the newest version stands still: nothing takes its place under the cursor.
  const [starting, setStarting] = useState(false)
  const { settled, newer, showNewer } = page
  const { start } = editor
  // biome-ignore lint/correctness/useExhaustiveDependencies: another state of the page is what goes on
  useEffect(() => {
    if (!starting) return
    if (newer !== null) showNewer()
    if (!settled) return
    setStarting(false)
    if (can) start()
  }, [starting, settled, newer, can])
  if (!can && !editor.on) return null
  return {
    ...editor,
    start: () => {
      // Its agent may have written since: what is read now is where Edit begins.
      page.retry()
      setStarting(true)
    },
  }
}

/** For selected words, the way to say what should change there. */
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

/** Over the page in front: the tools of the chosen text, and the comments that came with the page. */
function OverPage({
  editor,
  ask,
  notes,
  received,
  located,
}: {
  editor: PageEditor | null
  ask: ReturnType<typeof usePageAsk>
  notes: StopNotes
  received: ReturnType<typeof useReceived>
  located: readonly LocatedPlace[]
}) {
  return (
    <>
      {editor?.on ? (
        <SpotTools
          editor={editor}
          scale={1}
          tell={
            ask.onMark === undefined ? undefined : () => ask.tellRef.current?.({ kind: "edit-ask" })
          }
          told={notes.toldAt(editor.chosen?.box)}
        />
      ) : null}
      {received?.draw({ located, scale: 1, file: null })}
    </>
  )
}

/** What the bars show of Edit, a fixed number of values. */
const editorSays = (editor: PageEditor | null) => [
  editor?.on,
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
        now={inAppLook(version.html, worn.first)}
        look={worn.look}
        scale={1}
        full
        multi
        select
        focusable={front}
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
  /** What stands over the version in front. */
  over: ReactNode
  laidOut: (version: DrawnVersion, said: ArtifactLayout) => void
  own: (version: DrawnVersion) => Partial<FrameProps>
}) {
  const { height, laidOut, own, over, ...each } = frame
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
      {over}
    </div>
  )
}

export function DrawnPage({
  task,
  step,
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
  /** Its stage, as a link to this page names it. */
  step: string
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
    isWriting: () => writing.current,
  })
  const { shown, next, newer, promote, showNewer } = page
  const html = shown?.html
  const blank = useBlankPage(shown, page.retry, onSeen)
  const notes = useStopNotes({ page: pageKey({ scope: "task", id: task }, file), keep, edit })
  const [edits, setEdits] = useState(false)
  const ask = usePageAsk({
    ask: host.ask ?? undefined,
    keep,
    note: edits ? notes.field : undefined,
    file,
    title,
    html: html ?? "",
    drawn: shown?.drawn ?? html ?? "",
  })
  const { tellRef } = ask
  const tell = useCallback((data: Record<string, unknown>) => tellRef.current?.(data), [tellRef])
  const editor = useStopEditor({
    task,
    file,
    html: blank.retry === null ? html : undefined,
    notes,
    tell,
    page,
  })
  const editing = editor?.on === true
  useEffect(() => setEdits(editing), [editing])
  writing.current = ask.places > 0 || editing
  const [selection, setSelection] = useSelectedWords(box)
  const pins = useMemo(
    () => [...savedPins, ...notes.pins, ...ask.pins],
    [ask.pins, savedPins, notes.pins],
  )
  const received = useReceived({ task, step }, { version: signal })
  const from = received?.places
  const wanted = useMemo(
    () => [...places, ...notes.places, ...(from ?? [])],
    [places, notes.places, from],
  )
  const [located, setLocated] = useState<readonly LocatedPlace[]>([])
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
    editor,
    notes: notes.count,
    queued: notes.queued,
    refresh: () => {
      host.load(file).then(
        (now) => page.adopt(now, { redraw: true }),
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
    notes.count,
    notes.queued,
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
    tellRef: ask.tellRef,
    edit: editor?.frame,
    onEdit: editor?.onSaid,
    pins,
    places: wanted,
    onLocated: (said) => {
      setLocated(said)
      notes.onLocated(said)
      onLocated(said)
    },
    onColumn: setColumn,
    code: code.files,
    onCode: code.open,
    onSelection: setSelection,
    // The page hands every wheel on. Left to WebKit, a mouse wheel stays in the frame, where nothing
    // scrolls, as soon as a terminal is open beside it.
    onScroll: (scroll) => {
      const scroller = scrollerOf(box.current)
      // The person scrolls: the place they left last time is no longer brought back.
      scroller?.dispatchEvent(new Event("wheel"))
      scrollAsAsked(scroller, scroll)
    },
    onKey: (key) => key === "Escape" && writing.current && ask.handleEscape(),
    ...(ask.onMark !== undefined ? { onMark: ask.onMark } : {}),
  })
  return (
    <div className="stop-drawn" ref={box} data-testid="stop-page" hidden={aside}>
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
          over={
            aside ? null : (
              <OverPage
                editor={editor}
                ask={ask}
                notes={notes}
                received={received}
                located={located}
              />
            )
          }
        />
      ) : null}
      <AskField ask={host.ask} file={file} />
    </div>
  )
}
