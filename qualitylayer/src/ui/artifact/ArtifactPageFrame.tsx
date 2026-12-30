import type { CanvasRequest } from "../../core/artifact/canvas-assignment-types.ts"
// An artifact in its sandbox: an iframe with allow-scripts and no allow-same-origin, its page given as
// srcdoc with the no-network policy first, so it cannot reach the App, its token or the network. The
// bridge the server put into the page is its only voice: layout, deliberate feedback, selected words
// and the App's keys pressed inside it, accepted from this frame's own window only. What the App says
// goes to the page over its own line (`../sandbox-line.ts`).

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import type { ArtifactElementRef, ArtifactRect } from "../../core/artifact/format.ts"
import { type BridgeMessage, onScreen, readBridge } from "./artifact-frame-bridge.ts"
import { buildFrameSource } from "./artifact-frame-source.ts"
import { BlankPage } from "./BlankPage.tsx"
import type { EditSaid, FrameEdit } from "./edit/frame-edit.ts"
import type { PageTheme, PageTrouble } from "./page-watch.ts"
import { useDiagrams } from "./use-diagrams.ts"
import { usePageLine } from "./use-page-line.ts"
import { usePagePaint, useWornTheme } from "./use-page-paint.ts"

export { onScreen, readBridge }

export type ArtifactPart = {
  id: string
  label: string
  state?: string
  top: number
  left: number
  width: number
  height: number
  /** The area the artifact marks with `data-ql-focus` inside the part, in page pixels. */
  focus?: { top: number; left: number; width: number; height: number }
  /** What the part draws side to side, when narrower than its box, in page pixels. */
  ink?: { left: number; width: number }
}
export type ArtifactLayout = {
  width: number
  height: number
  contentHeight?: number
  parts: ArtifactPart[]
  /** The page's own headings, said by a page shown at its `full` length. */
  headings?: ArtifactHeading[]
  /** The files the page names as the code behind a part of it, each where it is first shown. */
  code?: ArtifactCodePlace[]
  /** The states the page declares with `data-ql-state`, in page order, and the one it shows. */
  states?: string[]
  state?: string
}
export type ArtifactHeading = { text: string; level: 1 | 2 | 3; top: number }
export type ArtifactCodePlace = { path: string; top: number }
/** A saved comment to find on the page as it is now; `target`, `section` and `quote` as it was marked. */
export type ArtifactPlace = {
  key: string
  y: number
  section?: string
  target?: ArtifactElementRef
  quote?: string
}
/** Where a saved comment stands now, in page pixels: on its element, only in its section, or nowhere. */
export type LocatedPlace =
  | { key: string; how: "gone" }
  | { key: string; how: "element" | "section"; box: ArtifactRect; hidden?: true }
/** One part the page shows, for telling what a revision changed (`artifact-change-marks.ts`). */
export type ArtifactSnapshotItem = {
  key: string
  text: string
  x: number
  y: number
  width: number
  height: number
  /** A control, heading or line: its size changing is a change too. */
  leaf?: boolean
}
/** What the person marked on the page: a spot, an element, a dragged region or selected words. */
export type ArtifactMark = {
  /** The source revision where this place was chosen; used only by the App. */
  reviewRevision?: string
  canvasElement?: string
  canvas?: CanvasRequest
  mark: "spot" | "element" | "region" | "text"
  /** In page pixels: the spot, or the element's, region's or passage's top left. */
  x: number
  y: number
  width?: number
  height?: number
  /** The `data-screen-label` of the part it is in. */
  section?: string
  /** Identified DOM element when clicking an element in Annotate mode (#268). */
  target?: ArtifactElementRef
  /** Identified DOM elements inside a dragged rectangle (#268). */
  targets?: ArtifactElementRef[]
  quote: string
  /** The place and the named parts around it, outermost first ("Card form", "Button · Pay €29"). */
  path?: string[]
  /** Select mode: the place's number in the frame, a Shift-click that adds it, or the place it widens. */
  place?: number
  add?: boolean
  replace?: number
  /** The passage's lines or the region, in the App's viewport pixels once `onMark` hears them. */
  boxes: { x: number; y: number; width: number; height: number }[]
  /** The spot on screen, for the pin. */
  point?: { x: number; y: number }
}

/** Persistent overlay drawn inside the artifact frame for multi-place annotations (#268). */
export type ArtifactPinOverlay = {
  num: number
  /** `select`: a chosen place (outline, corner brackets); `pending`: sent, waiting for the agent's
   *  revision (a numbered dot, a check once `done`); `changed`: what a revision changed (a wash). */
  kind: "element" | "region" | "spot" | "select" | "pending" | "changed"
  done?: boolean
  x: number
  y: number
  width: number
  height: number
  active?: boolean
}
/** From the frame's left edge, in page pixels. */
export type ArtifactColumn = { left: number; width: number }
export type ArtifactScroll = { x: number; y: number; unit: 0 | 1 | 2 | 3 }

type FrameHandlers = {
  onSnapshot?: (items: ArtifactSnapshotItem[], document?: string) => void
  onMark?: (mark: ArtifactMark) => void
  onSelection?: (selection: ArtifactMark | null) => void
  onLayout?: (layout: ArtifactLayout) => void
  /** The packed page that supplied a layout in the current visible frame. */
  onDrawn?: ((html: string) => void) | undefined
  onKey?: (key: string) => void
  onScroll?: (scroll: ArtifactScroll) => void
  onAnchor?: (position: { x: number; y: number }) => void
  onPage?: (page: string, section?: string) => void
  onRuntimeError?: (message: string) => void
  /** The person opened a part of the page that names one of the `code` files. */
  onCode?: (path: string) => void
  /** Where the saved comments of `places` stand, again whenever the page moves one. */
  onLocated?: (places: LocatedPlace[]) => void
  /** Which text is chosen on a page being edited, and the words typed into one. */
  onEdit?: (said: EditSaid) => void
  /** The column the page sets its content in, said by a page dressed in the App's `look`. */
  onColumn?: (column: ArtifactColumn) => void
}

type Props = FrameHandlers & {
  query?: string
  /** Another page is loaded into the frame. */
  html: string
  /** The page as it is now, where the person changed it in the frame since that was loaded. */
  now?: string | undefined
  title: string
  /** The width the page is laid out at, in its own CSS pixels. */
  width: number
  /** Its height; the page's own once it said so. */
  height: number
  scale: number
  /**
   * Feedback is armed: the page is held and the next click marks a spot, a drag an area. Without it
   * the page works as authored; marks are offered only when `onMark` is given.
   */
  armed?: boolean
  /** Stay armed across multiple element/region marks for batch screen feedback (#268). */
  multi?: boolean
  /**
   * Select mode: Feedback stays on while the person points, a click chooses the element it lands on,
   * Shift adds another place, and Escape is only told (the App clears the places, then leaves).
   */
  select?: boolean
  /** The state to show of a page that declares `data-ql-state`; kept across reloads. */
  state?: string
  /** Receives a function that tells the page something (widen, drop, clear a place). */
  tellRef?: { current: ((data: Record<string, unknown>) => void) | null }
  /** Numbered pin/region overlays rendered inside the frame (#268). */
  pins?: readonly ArtifactPinOverlay[]
  className?: string
  theme?: "light" | "dark"
  /**
   * An inline preview: the page cannot take focus or scroll anything into view, so an artifact that
   * autofocuses its own controls never moves the page around it. Cards and full size stay interactive.
   */
  still?: boolean
  /**
   * The page is shown at its full length: give the frame the height `onLayout` says. The page then
   * takes the heights of an ordinary window, so it can also get shorter, and says its headings.
   */
  full?: boolean
  /** The page takes the keyboard also where nothing in it does: Safari and the Mac App scroll by key only then. */
  focusable?: boolean
  /** The App's colours, for a page dressed in them (steps/stop/page-look.ts), again when they change. */
  look?: Readonly<Record<string, string>> | undefined
  /** Saved comments to find on this page (`onLocated`); a stable array, or it is asked again. */
  places?: readonly ArtifactPlace[]
  /** The files whose parts open (`onCode`), as the page names them; a stable array. */
  code?: readonly string[]
  /** Edit is on: the texts of the source the person can change on the page. */
  edit?: FrameEdit | undefined
  /**
   * What stands here while the page shows nothing: a card with a way on, only the words (`line`, for a
   * small picture of the page), or nothing (`none`) where the caller says it (`onTrouble`).
   */
  blank?: "card" | "line" | "none"
  onTrouble?: (trouble: PageTrouble | null) => void
  /** Shows the page in the other theme with the caller's own switch; without it only this frame changes. */
  onTheme?: ((theme: PageTheme) => void) | undefined
  /** Asks the page's agent about it. */
  onAsk?: ((mark: ArtifactMark) => void) | undefined
}

const NO_CODE: readonly string[] = []

/** The margin of the dotted canvas around the page's card, in px (`.dg-cvs` pads by the same). */
export const CANVAS_PAD = 24

/** The width a page may fill in a canvas `room` px wide: the room less the margin on both sides. */
export const fitRoom = (room: number): number => Math.max(room - 2 * CANVAS_PAD, room / 2)

/** What the page may say now: marks only where they are offered, and only while a click makes one. */
type Listening = Record<"marking" | "armed" | "editing", boolean>

function dispatchSelectionMessage(
  selection: ArtifactMark | null,
  frame: HTMLIFrameElement,
  handlers: FrameHandlers,
  live: Listening,
) {
  if (!live.marking || live.armed || live.editing || selection === null) {
    handlers.onSelection?.(null)
    return
  }
  handlers.onSelection?.({ ...selection, boxes: onScreen(frame, selection.boxes) })
}

function dispatchMarkMessage(
  mark: ArtifactMark,
  frame: HTMLIFrameElement,
  handlers: FrameHandlers,
  live: Listening,
) {
  if (!live.marking || !(live.armed || live.editing)) return
  const [point] = onScreen(frame, [{ x: mark.x, y: mark.y, width: 0, height: 0 }])
  handlers.onMark?.({
    ...mark,
    boxes: onScreen(frame, mark.boxes),
    ...(point ? { point: { x: point.x, y: point.y } } : {}),
  })
}

function dispatchBridgeMessage(
  said: BridgeMessage,
  frame: HTMLIFrameElement,
  handlers: FrameHandlers,
  live: Listening & { code: readonly string[] },
) {
  switch (said.kind) {
    case "layout":
      handlers.onLayout?.(said.layout)
      break
    case "selection":
      dispatchSelectionMessage(said.selection, frame, handlers, live)
      break
    case "scroll":
      handlers.onScroll?.(said.scroll)
      break
    case "anchor":
      handlers.onAnchor?.({ x: said.x, y: said.y })
      break
    case "page":
      handlers.onPage?.(said.page, said.section)
      break
    case "runtime-error":
      handlers.onRuntimeError?.(said.message)
      break
    case "mark":
      dispatchMarkMessage(said.mark, frame, handlers, live)
      break
    case "key":
      handlers.onKey?.(said.key)
      break
    case "snapshot":
      handlers.onSnapshot?.(said.items, said.document)
      break
    case "code":
      if (live.code.includes(said.path)) handlers.onCode?.(said.path)
      break
    case "located":
      handlers.onLocated?.(said.places)
      break
    case "column":
      handlers.onColumn?.(said.column)
      break
    case "edit":
      handlers.onEdit?.(said.said)
      break
  }
}

type Mode = Pick<Props, "state" | "theme" | "look" | "pins" | "edit"> &
  Record<"marking" | "armed" | "multi" | "select" | "pan" | "full", boolean> & {
    code: readonly string[]
  }

/** The page takes the keyboard for Edit, never from a tool being used or a dialog that stands over it. */
const focusIsFree = (frame: HTMLIFrameElement | null) =>
  (document.activeElement ?? document.body) === document.body &&
  !frame?.closest("[inert], [aria-hidden=true]")

/** What the page may do and how it looks, as the bridge hears it. Nothing is armed without marks. */
function modeMessage({ marking, armed, multi, select, pan, full, code, ...said }: Mode) {
  const { state, theme, look, pins, edit } = said
  return {
    type: "ql:artifact",
    kind: "mode",
    mark: marking,
    armed: marking && armed,
    multi: marking && multi,
    select: marking && select,
    ...(state !== undefined ? { state } : {}),
    theme,
    pan,
    full,
    code,
    ...(look !== undefined ? { look } : {}),
    ...(pins !== undefined ? { pins } : {}),
    edit: { on: edit !== undefined, ...edit },
  }
}

/**
 * What the frame is loaded with. Whatever loads it again (another `html`, a try, `by`), it starts from the
 * page as it is `now`; the person's change of it alone loads nothing, the frame shows that already.
 * `again` counts the loads of a source it holds already: only a new frame takes the words typed in it away.
 */
function useFrameLoad(
  build: (page: string) => string,
  { html, now, by }: { html: string; now: string | undefined; by: string },
) {
  const loaded = useRef<{ source: string; again: number; epoch: number } | null>(null)
  const latest = useRef({ build, now })
  latest.current = { build, now }
  // biome-ignore lint/correctness/useExhaustiveDependencies: these are what loads the frame again
  const load = useMemo(() => {
    const source = latest.current.build(latest.current.now ?? html)
    const { again = 0, epoch = 0 } = loaded.current ?? {}
    return {
      source,
      again: loaded.current?.source === source ? again + 1 : again,
      epoch: epoch + 1,
    }
  }, [html, by])
  useLayoutEffect(() => {
    loaded.current = load
  }, [load])
  return load
}

/** The page, once its diagrams are drawn; most pages have none and are there at once. */
export function ArtifactPageFrame(props: Props) {
  const page = useDiagrams(props)
  return page === null ? null : <DrawnPageFrame {...props} {...page} />
}

function DrawnPageFrame({
  query,
  html,
  now,
  packed,
  title,
  width,
  height,
  scale,
  armed = false,
  multi = false,
  select = false,
  state,
  tellRef,
  pins,
  onSnapshot,
  onMark,
  onSelection,
  onLayout,
  onDrawn,
  onKey,
  onScroll,
  onAnchor,
  onPage,
  onRuntimeError,
  onCode,
  onLocated,
  onColumn,
  onEdit,
  className,
  theme: given,
  still = false,
  full = false,
  focusable = false,
  look,
  places,
  code = NO_CODE,
  edit,
  blank = "line",
  onTrouble,
  onTheme,
  onAsk,
}: Props & { packed: string }) {
  const frame = useRef<HTMLIFrameElement | null>(null)
  const [theme, wear] = useWornTheme(given, html)
  const initialTheme = useRef(theme)
  initialTheme.current = theme
  const [attempt, setAttempt] = useState(0)
  const build = (page: string) => buildFrameSource(page, query, still, initialTheme.current)
  const { source, again, epoch } = useFrameLoad(build, {
    html,
    now,
    by: `${attempt}:${query}:${still}`,
  })
  const tries = [attempt + again, setAttempt] as const
  const { trouble, retry } = usePagePaint({ frame, source, onTrouble, tries })
  // One frame shows every revision, so a page counts as drawn only once its own load is over.
  const shown = useRef(0)
  const witnessed = useRef<{ packed: string; callback: typeof onDrawn } | null>(null)
  const reportDrawn = useCallback(() => {
    if (!onDrawn || shown.current !== epoch || document.visibilityState !== "visible") return
    const el = frame.current
    if (!el || el.closest("[hidden],[inert],[aria-hidden=true]") || !el.getClientRects().length)
      return
    if (witnessed.current?.packed === packed && witnessed.current.callback === onDrawn) return
    witnessed.current = { packed, callback: onDrawn }
    onDrawn(packed)
  }, [epoch, packed, onDrawn])
  useLayoutEffect(() => {
    reportDrawn()
    document.addEventListener("visibilitychange", reportDrawn)
    return () => document.removeEventListener("visibilitychange", reportDrawn)
  }, [reportDrawn])
  const handlers: FrameHandlers = {
    onSnapshot,
    onLayout: (layout) => {
      onLayout?.(layout)
      reportDrawn()
    },
    onKey,
    onScroll,
    onAnchor,
    onPage,
    onRuntimeError,
    onCode,
    onLocated,
    onColumn,
    onEdit,
    onMark,
    onSelection,
  }
  const marking = onMark !== undefined
  // Marks the page reports are only heard while they are offered: a stray message after Feedback
  // was cancelled opens nothing.
  const live = { marking, armed, editing: edit !== undefined, code }
  const pan = onScroll !== undefined
  const mode = useMemo(
    () =>
      modeMessage({
        marking,
        armed,
        multi,
        select,
        state,
        theme,
        pan,
        full,
        code,
        look,
        pins,
        edit,
      }),
    [marking, armed, multi, select, state, theme, pan, full, code, look, pins, edit],
  )
  usePageLine({
    frame,
    mode,
    places,
    tellRef,
    hear: (data, from) => {
      const said = readBridge(data)
      if (said !== null) dispatchBridgeMessage(said, from, handlers, live)
    },
  })
  // Armed, the page takes the keyboard: Tab walks its controls, Enter marks, Escape leaves.
  const editing = edit !== undefined
  useEffect(() => {
    if (armed && marking) frame.current?.focus({ preventScroll: true })
  }, [armed, marking])
  useEffect(() => {
    if (editing && focusIsFree(frame.current)) frame.current?.focus({ preventScroll: true })
  }, [editing])
  return (
    <>
      <iframe
        key={attempt + again}
        ref={frame}
        title={title}
        className={className}
        {...(focusable ? { tabIndex: 0 } : {})}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        srcDoc={source}
        onLoad={() => {
          shown.current = epoch
          reportDrawn()
        }}
        style={{ width, height, transform: `scale(${scale})` }}
        data-testid="artifact-page-frame"
        data-theme={theme}
      />
      {trouble !== null && blank !== "none" ? (
        <BlankPage
          trouble={trouble}
          size={{ width: width * scale, height: height * scale }}
          look={blank}
          onTheme={onTheme ?? wear}
          onRetry={retry}
          onAsk={onAsk}
        />
      ) : null}
    </>
  )
}
