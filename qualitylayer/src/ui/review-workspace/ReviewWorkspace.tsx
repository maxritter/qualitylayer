// The task's code: the change read like a pull request's Files changed, in the page's place under the
// task's two rows; a step's tab or Esc goes back. The tree groups the files
// by the steps that built them. The diff viewer comes from /diffs.js (load.ts) and draws split or
// unified, coloured, with findings and comments on their lines. A click on a line number, or a drag or
// Shift-click over several, marks those lines: the quick field opens there (`onMark`).
// What is open stands still while agents write (`fresh`). Viewed marks are this person's, kept on this
// computer per task: a commit of the same text keeps them, any other edit makes the file unread again.

import { cn } from "cn"
import {
  type CSSProperties,
  type MutableRefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import type { Editor } from "../../core/config-values.ts"
import type { LineFinding } from "../../core/review/findings.ts"
import type { WalkFile, Walkthrough } from "../../core/review/walkthrough.ts"
import type { Comment } from "../api.ts"
import type { Anchor } from "../timeline/FilesChanged.tsx"
import type { ReviewFileGroups } from "../timeline/Walkthrough.tsx"
import { ChangeDetails } from "./ChangeDetails.tsx"
import { CodeTools } from "./CodeTools.tsx"
import {
  type DiffLayout,
  useDiffLayout,
  useEscapeClose,
  usePointerPosition,
} from "./code-window.ts"
import { useFocusLayer } from "./focus.ts"
import { type Newer, NOTHING_NEWER, newerCount } from "./freshness.ts"
import type { LineNote } from "./line-notes.ts"
import type { FilePart } from "./parts.ts"
import type { MarkdownMode, ReadingMode } from "./reading.ts"
import { NOT_SHOWN, type ShownCode, wayBack } from "./shown-code.ts"
import { type SourceLoader, useReviewSource } from "./source.tsx"
import { Tree, treeWidth } from "./Tree.tsx"
import { useDiffFiles } from "./useDiffFiles.ts"
import { useViewerSync } from "./useViewerSync.ts"
import { useWorkspaceFiles } from "./useWorkspaceFiles.ts"
import { type ChoiceState, useViewerInstance } from "./useWorkspaceViewer.ts"
import { WorkspaceMainBody } from "./WorkspaceChrome.tsx"
import { WorkspaceSlots } from "./WorkspaceSlots.tsx"
import {
  contentMark,
  countsOf,
  FOLDED,
  type Folds,
  readViewed,
  type SelectedRange,
  type Side,
  writeViewed,
} from "./workspace-model.ts"
import "./workspace.css"

export { viewedCount } from "./workspace-model.ts"

/** What is newer than the opened change, and the ways to take it over. */
export type Fresh = {
  newer: Newer
  take: (paths: readonly string[]) => void
  showNewest: () => void
  /** Read the change again: a version that can no longer be read has a newer one. */
  refresh: () => void
}
const STILL: Fresh = {
  newer: NOTHING_NEWER,
  take: () => {},
  showNewest: () => {},
  refresh: () => {},
}

export type ReviewWorkspaceProps = {
  taskId: string
  fresh?: Fresh
  view: ReviewFileGroups & Pick<Partial<Walkthrough>, "columns" | "rounds">
  comments: readonly Comment[]
  /** Findings, comments and drafted comments, each under its line. */
  notes?: readonly LineNote[]
  deciding: boolean
  /** Agents fix the change now: an open finding is theirs. */
  fixing?: boolean
  /** What the page behind the code names of it: those files' headers lead back to their part. */
  shown?: ShownCode
  /** Open on one file instead of all: while agents write, only what is read is loaded. */
  oneFile?: boolean
  loadDiff: (
    path: string,
    signal?: AbortSignal,
    revision?: string,
    since?: string,
  ) => Promise<string>
  loadSource?: SourceLoader
  open?: { editor: Editor; run: (path: string) => void }
  onMark?: (mark: CodeMark) => void
  onFinding?: (f: LineFinding, kind: "adopted" | "dismissed", reason?: string) => Promise<void>
  /** Takes back a comment that still waits for the decision. */
  onRemoveComment?: (id: string) => Promise<void>
  file: string | null
  initialSlice?: number | null
  onClose: () => void
  onClearChanges?: () => Promise<void>
}

/** Lines of a file marked in the viewer, with their text and where on screen the marking ended. */
export type CodeMark = {
  path: string
  side: Anchor["side"]
  start: number
  end: number
  quote: string
  /** The version of the file the lines were marked in. */
  stamp?: string
  at: { x: number; y: number }
  clear: () => void
}

function useViewedMarks(taskId: string) {
  const [viewed, setViewed] = useState(() => readViewed(taskId))
  const isViewed = useCallback(
    (f: WalkFile) => viewed[f.path] !== undefined && viewed[f.path] === contentMark(f),
    [viewed],
  )
  const setFilesViewed = (files: readonly WalkFile[], on: boolean) =>
    setViewed((prev) => {
      const next = { ...prev }
      for (const f of files) {
        if (on) next[f.path] = contentMark(f)
        else delete next[f.path]
      }
      writeViewed(taskId, next)
      return next
    })
  const setFileViewed = (file: WalkFile, on: boolean) => setFilesViewed([file], on)
  return { isViewed, setFilesViewed, setFileViewed }
}

function useWorkspaceState(props: ReviewWorkspaceProps) {
  const [focus, setFocus] = useState(false)
  const [showDiagrams, setShowDiagrams] = useState(false)
  const [activeSlice, setActiveSlice] = useState<number | null>(() => props.initialSlice ?? null)
  const [sinceRound, setSinceRound] = useState<string | null>(null)
  const [folds, setFolds] = useState<Folds>(FOLDED)
  const [mode, setMode] = useState<ReadingMode>("diff")
  const [format, setFormat] = useState<MarkdownMode>("source")
  const [versionChoice, setVersionChoice] = useState<{ path: string; stamp: string } | null>(null)
  const request = JSON.stringify([props.taskId, props.file])
  const [choice, setChoice] = useState<ChoiceState | null>(null)
  const explicit = choice?.request === request ? choice : null

  useLayoutEffect(() => {
    setChoice((previous) => (previous?.request === request ? previous : null))
  }, [request])

  return {
    focus,
    setFocus,
    showDiagrams,
    setShowDiagrams,
    activeSlice,
    setActiveSlice,
    sinceRound,
    setSinceRound,
    folds,
    setFolds,
    mode,
    setMode,
    format,
    setFormat,
    versionChoice,
    setVersionChoice,
    request,
    explicit,
    setChoice,
  }
}

/** Lines added and removed per file, from the diffs already on screen. */
export type LineCounts = ReadonlyMap<string, { additions: number; deletions: number }>

/**
 * The newer versions a person did not have to ask for: a file they choose opens as it is now, and one
 * whose opened version can no longer be read is replaced by the version there is.
 */
function useNewerFiles(
  fresh: Fresh,
  current: string | null,
  errors: ReadonlyMap<string, string>,
  choose: (path: string) => void,
) {
  const { newer, take } = fresh
  useEffect(() => {
    const lost = [...newer.changed, ...newer.removed].filter((path) => errors.has(path))
    if (lost.length > 0) take(lost)
  }, [newer, take, errors])
  return useCallback(
    (path: string) => {
      if (path !== current && newer.changed.includes(path)) take([path])
      choose(path)
    },
    [newer, take, current, choose],
  )
}

type Place = {
  props: ReviewWorkspaceProps
  ui: ReturnType<typeof useWorkspaceState>
  derived: ReturnType<typeof useWorkspaceFiles>
  go: (path: string) => void
}

/** The row's tools for the code that is open. */
function Tools({
  props,
  ui,
  derived,
  go,
  viewed,
  layout,
}: Place & { viewed: number; layout: DiffLayout }) {
  const { fresh = STILL, view } = props
  const { current, order, only } = derived
  const index = order.findIndex((file) => file.path === current)
  const choose = (one: boolean) => {
    if (current) ui.setChoice({ request: ui.request, path: current, only: one })
  }
  return (
    <CodeTools
      viewed={viewed}
      total={derived.allReadableOrder.length}
      newer={newerCount(fresh.newer)}
      onNewest={fresh.showNewest}
      reading={{
        index,
        count: order.length,
        onGo: (offset) => {
          const file = order[index + offset]
          if (file) go(file.path)
        },
        only,
        onOnly: choose,
        mode: ui.mode,
        onMode: (mode) => {
          ui.setMode(mode)
          choose(mode === "file" || only)
        },
        layout,
        markdown: current?.endsWith(".md") === true,
        format: ui.format,
        onFormat: ui.setFormat,
        modified: derived.selectedFile?.status === "M",
        tree: !ui.focus,
        onTree: () => ui.setFocus((on) => !on),
        rounds: view.rounds,
        sinceRound: ui.sinceRound,
        onSinceRound: (revision) => {
          ui.setSinceRound(revision)
          ui.setShowDiagrams(false)
        },
        hasDiagrams: view.slices.length >= 2,
        diagrams: ui.showDiagrams,
        onDiagrams: () => ui.setShowDiagrams((on) => !on),
      }}
    />
  )
}

function FileTree({
  props,
  ui,
  derived,
  unreadable,
  counts,
  isViewed,
  setFilesViewed,
  go,
  selectSlice,
}: Place & {
  unreadable: readonly string[]
  counts: LineCounts
  isViewed: (file: WalkFile) => boolean
  setFilesViewed: (files: readonly WalkFile[], on: boolean) => void
  selectSlice: (slice: number | null, file?: string | null) => void
}) {
  return (
    <Tree
      groups={derived.groups}
      lookFirst={derived.lookFirst}
      files={derived.filesByPath}
      comments={derived.commentCounts}
      unreadable={unreadable}
      counts={counts}
      newer={props.fresh?.newer.changed ?? []}
      activeSlice={ui.activeSlice}
      onSelectSlice={(slice) => selectSlice(slice)}
      details={
        <ChangeDetails
          scope={props.view.changeScope}
          comments={derived.unassigned}
          clear={props.onClearChanges}
        />
      }
      current={derived.current}
      isViewed={isViewed}
      onGo={(path) => {
        ui.setShowDiagrams(false)
        if (ui.activeSlice !== null && derived.facts.get(path)?.slice !== ui.activeSlice)
          ui.setActiveSlice(null)
        go(path)
      }}
      onViewed={setFilesViewed}
      folds={{
        generated: {
          count: derived.folded.generated,
          shown: ui.folds.generated,
          toggle: () => ui.setFolds((f) => ({ ...f, generated: !f.generated })),
        },
        documents: {
          count: derived.folded.documents,
          shown: ui.folds.documents,
          toggle: () => ui.setFolds((f) => ({ ...f, documents: !f.documents })),
        },
      }}
    />
  )
}

function useWorkspaceNavigation(
  ui: ReturnType<typeof useWorkspaceState>,
  derived: ReturnType<typeof useWorkspaceFiles>,
  opened: MutableRefObject<{ request: string; path: string; preceding?: string } | null>,
  userScroll: MutableRefObject<boolean>,
) {
  const go = useCallback(
    (path: string) => {
      if (!derived.order.some((file) => file.path === path)) return
      userScroll.current = false
      opened.current = null
      ui.setChoice({ request: ui.request, path, only: derived.only || derived.missing !== null })
    },
    [derived.order, ui.request, ui.setChoice, derived.only, derived.missing, opened, userScroll],
  )
  const selectSlice = useCallback(
    (slice: number | null, file?: string | null) => {
      ui.setActiveSlice(slice)
      ui.setShowDiagrams(false)
      const fallback =
        slice !== null ? derived.groups.find((g) => g.n === slice)?.files[0]?.path : null
      const nextFile = file ?? fallback
      if (nextFile)
        ui.setChoice({
          request: ui.request,
          path: nextFile,
          only: derived.only || derived.missing !== null,
        })
    },
    [
      derived.groups,
      derived.missing,
      derived.only,
      ui.request,
      ui.setActiveSlice,
      ui.setChoice,
      ui.setShowDiagrams,
    ],
  )
  return { go, selectSlice }
}

export function ReviewWorkspace(props: ReviewWorkspaceProps) {
  const { view, comments, deciding, taskId, fresh = STILL } = props
  const ui = useWorkspaceState(props)
  const derived = useWorkspaceFiles({
    view,
    comments,
    notes: props.notes,
    deciding,
    oneFile: props.oneFile === true,
    folds: ui.folds,
    sinceRound: ui.sinceRound,
    activeSlice: ui.activeSlice,
    initialFile: props.file,
    explicit: ui.explicit,
    mode: ui.mode,
    versionChoice: ui.versionChoice,
  })
  const source = useReviewSource(
    derived.selectedFile,
    ui.mode === "file",
    props.loadSource,
    derived.selectedPart,
  )
  const rendered =
    ui.mode === "file" && derived.current?.endsWith(".md") === true && ui.format === "rendered"
  const reading = useRef({ mode: ui.mode, rendered, side: "additions" as Side })
  const partStatus = derived.selectedPart?.part?.status ?? derived.selectedFile?.status
  reading.current = {
    mode: ui.mode,
    rendered,
    side: partStatus === "D" ? "deletions" : "additions",
  }

  const { isViewed, setFilesViewed, setFileViewed } = useViewedMarks(taskId)
  const marks = useRef(props.onMark)
  marks.current = props.onMark
  const markLines = useRef<(item: FilePart, range: SelectedRange) => void>(() => {})
  const pointer = usePointerPosition()
  const opened = useRef<{ request: string; path: string; preceding?: string } | null>(null)
  const userScroll = useRef(false)

  const root = useFocusLayer<HTMLElement>()
  const column = useRef<HTMLElement | null>(null)
  const layout = useDiffLayout(column)
  const { state, slots, host, viewer, parseRef } = useViewerInstance({
    split: layout.split,
    partsById: derived.partsById,
    reading,
    marks,
    markLines,
  })
  const diffs = useDiffFiles({
    files: derived.activeOrder,
    current: derived.current,
    parse: state === "ready" ? parseRef.current : null,
    load: props.loadDiff,
    since: ui.sinceRound,
  })
  useViewerSync({
    viewer,
    state,
    taskId,
    mode: ui.mode,
    only: derived.only,
    rendered,
    request: ui.request,
    initialFile: props.file,
    explicit: ui.explicit,
    current: derived.current,
    activeOrder: derived.activeOrder,
    selectedFile: derived.selectedFile,
    selectedPart: derived.selectedPart,
    source: source.source,
    loaded: diffs.loaded,
    notes: derived.notes,
    partsById: derived.partsById,
    isViewed,
    reading,
    marks,
    markLines,
    pointer,
    opened,
    userScroll,
    setChoice: ui.setChoice,
  })

  const { go: choose, selectSlice } = useWorkspaceNavigation(ui, derived, opened, userScroll)
  const go = useNewerFiles(fresh, derived.current, diffs.errors, choose)
  const counts = useMemo<LineCounts>(
    () => new Map([...diffs.loaded].map(([path, loaded]) => [path, countsOf(loaded)])),
    [diffs.loaded],
  )
  const retry = (paths: readonly string[]) => {
    fresh.refresh()
    diffs.retry(paths)
  }
  const shownOf = wayBack(props.shown ?? NOT_SHOWN, props.onClose)
  useEscapeClose(root, props.onClose)
  const mainLabel = ui.showDiagrams ? "Change flow" : ui.mode === "diff" ? "Diff" : "Full file"
  const workspaceClass = cn(
    "rw",
    ui.focus && "rw-focused",
    (derived.missing !== null || derived.only) && "rw-file-choice",
  )

  return (
    <section
      ref={root}
      tabIndex={-1}
      className="rw-place"
      aria-label="Review the code"
      data-testid="review-workspace"
    >
      <Tools
        props={props}
        ui={ui}
        derived={derived}
        go={go}
        viewed={derived.allReadableOrder.filter(isViewed).length}
        layout={layout}
      />
      <div
        className={workspaceClass}
        style={{ "--rw-tree": `${treeWidth(derived.filesByPath.keys())}px` } as CSSProperties}
      >
        <FileTree
          props={props}
          ui={ui}
          derived={derived}
          unreadable={[...diffs.errors.keys()]}
          counts={counts}
          isViewed={isViewed}
          setFilesViewed={setFilesViewed}
          go={go}
          selectSlice={selectSlice}
        />
        <section ref={column} className="rw-main" aria-label={mainLabel}>
          <WorkspaceMainBody
            showDiagrams={ui.showDiagrams}
            view={view}
            fresh={fresh}
            shownOf={shownOf}
            activeSliceObj={derived.activeSliceObj}
            activeSliceFiles={derived.activeSliceFiles}
            activeSlice={ui.activeSlice}
            selectedFile={derived.selectedFile}
            selectedParts={derived.selectedParts}
            selectedPart={derived.selectedPart}
            current={derived.current}
            missing={derived.missing}
            orderCount={derived.order.length}
            activeOrderCount={derived.activeOrder.length}
            state={state}
            mode={ui.mode}
            source={source}
            rendered={rendered}
            loadedCount={diffs.loaded.size}
            hasCurrentLoaded={derived.current !== null && diffs.loaded.has(derived.current)}
            errors={diffs.errors}
            facts={derived.facts}
            titles={derived.titles}
            isViewed={isViewed}
            setFilesViewed={setFilesViewed}
            setFileViewed={setFileViewed}
            setActiveSlice={ui.setActiveSlice}
            selectSlice={selectSlice}
            setVersionChoice={ui.setVersionChoice}
            retryDiffs={retry}
            setMode={ui.setMode}
            setFormat={ui.setFormat}
          />
          <div
            ref={host}
            className="rw-host"
            hidden={ui.showDiagrams || derived.missing !== null || rendered}
          />
        </section>
        <WorkspaceSlots
          slots={slots}
          partsById={derived.partsById}
          facts={derived.facts}
          titles={derived.titles}
          notes={derived.notes}
          counts={counts}
          mode={ui.mode}
          rendered={rendered}
          request={ui.request}
          open={props.open}
          canMark={props.onMark !== undefined}
          shownOf={shownOf}
          fixing={props.fixing === true}
          onFinding={props.onFinding}
          onRemoveComment={props.onRemoveComment}
          isViewed={isViewed}
          pointer={pointer}
          viewer={viewer}
          markLines={markLines}
          setVersionChoice={ui.setVersionChoice}
          setChoice={ui.setChoice}
          setMode={ui.setMode}
          setFileViewed={setFileViewed}
        />
      </div>
    </section>
  )
}
