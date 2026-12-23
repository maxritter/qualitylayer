// Synchronizes items, line marking, and scroll tracking for ReviewWorkspace's CodeView.

import { type MutableRefObject, useEffect, useLayoutEffect, useRef } from "react"
import type { WalkFile } from "../../core/review/walkthrough.ts"
import { HEADER_PX } from "./FileHeader.tsx"
import type { LineNote } from "./line-notes.ts"
import { type FilePart, fileParts } from "./parts.ts"
import type { ReadingMode } from "./ReadingControls.tsx"
import type { CodeMark } from "./ReviewWorkspace.tsx"
import type { ReviewSource } from "./source.tsx"
import type { ChoiceState } from "./useWorkspaceViewer.ts"
import { buildDiffViewerItems, buildFileViewerItems, createCodeMark } from "./workspace-items.ts"
import {
  type FileDiff,
  type SelectedRange,
  type Side,
  stampOf,
  type Viewer,
} from "./workspace-model.ts"

function subscribeScrollTracking(params: {
  viewer: Viewer | null
  state: "loading" | "ready" | "failed"
  only: boolean
  request: string
  partsById: ReadonlyMap<string, FilePart>
  opened: MutableRefObject<{ request: string; path: string; preceding?: string } | null>
  userScroll: MutableRefObject<boolean>
  setChoice: (choice: ChoiceState | null) => void
}): (() => void) | undefined {
  const { viewer, state, only, request, partsById, opened, userScroll, setChoice } = params
  if (state !== "ready" || only) return undefined
  const container = viewer?.getContainerElement?.()
  if (!viewer || !container) return undefined
  const manual = () => {
    userScroll.current = true
  }
  const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const
  for (const name of events) container.addEventListener(name, manual, { passive: true })
  const unsubscribe = viewer.subscribeToScroll(() => {
    if (!userScroll.current) return
    const top = container.getBoundingClientRect().top
    const visible = viewer
      .getRenderedItems()
      .find((item) => item.element.getBoundingClientRect().bottom > top + HEADER_PX)
    const item = visible ? partsById.get(visible.id) : undefined
    if (!item) return
    opened.current = { request, path: item.file.path }
    setChoice({ request, path: item.file.path, only: false })
  })
  return () => {
    unsubscribe()
    for (const name of events) container.removeEventListener(name, manual)
  }
}

function scrollToTargetItem(params: {
  viewer: Viewer | null
  mode: ReadingMode
  current: string | null
  initialFile: string | null
  explicit: ChoiceState | null
  request: string
  activeOrder: readonly WalkFile[]
  loaded: ReadonlyMap<string, readonly FileDiff[]>
  source: ReviewSource | undefined
  selectedPart: FilePart | undefined
  selectedFile: WalkFile | undefined
  opened: MutableRefObject<{ request: string; path: string; preceding?: string } | null>
  userScroll: MutableRefObject<boolean>
}): void {
  const {
    viewer,
    mode,
    current,
    initialFile,
    explicit,
    request,
    activeOrder,
    loaded,
    source,
    selectedPart,
    selectedFile,
    opened,
    userScroll,
  } = params
  const ready = mode === "diff" ? current !== null && loaded.has(current) : source !== undefined
  if (current === null || (initialFile === null && explicit === null) || !ready) return
  const index = activeOrder.findIndex((file) => file.path === current)
  const preceding = JSON.stringify(
    activeOrder
      .slice(0, index)
      .flatMap((file) => (loaded.has(file.path) ? [[file.path, stampOf(file)]] : [])),
  )
  const sameChoice = opened.current?.request === request && opened.current.path === current
  if (sameChoice && (userScroll.current || opened.current?.preceding === preceding)) return
  if (!sameChoice) userScroll.current = false
  opened.current = { request, path: current, preceding }
  const scrollId =
    mode === "file"
      ? (selectedPart?.id ?? current)
      : selectedFile
        ? (fileParts(selectedFile)[0]?.id ?? current)
        : current
  viewer?.scrollTo({ type: "item", id: scrollId, align: "start" } as never)
}

export function useViewerSync(params: {
  viewer: MutableRefObject<Viewer | null>
  state: "loading" | "ready" | "failed"
  taskId: string
  mode: ReadingMode
  only: boolean
  rendered: boolean
  request: string
  initialFile: string | null
  explicit: ChoiceState | null
  current: string | null
  activeOrder: readonly WalkFile[]
  selectedFile: WalkFile | undefined
  selectedPart: FilePart | undefined
  source: ReviewSource | undefined
  loaded: ReadonlyMap<string, readonly FileDiff[]>
  notes: ReadonlyMap<string, LineNote[]>
  partsById: ReadonlyMap<string, FilePart>
  isViewed: (file: WalkFile) => boolean
  reading: MutableRefObject<{ mode: ReadingMode; rendered: boolean; side: Side }>
  marks: MutableRefObject<((mark: CodeMark) => void) | undefined>
  markLines: MutableRefObject<(item: FilePart, range: SelectedRange) => void>
  pointer: MutableRefObject<{ x: number; y: number }>
  opened: MutableRefObject<{ request: string; path: string; preceding?: string } | null>
  userScroll: MutableRefObject<boolean>
  setChoice: (choice: ChoiceState | null) => void
}) {
  const {
    viewer,
    state,
    taskId,
    mode,
    only,
    rendered,
    request,
    initialFile,
    explicit,
    current,
    activeOrder,
    selectedFile,
    selectedPart,
    source,
    loaded,
    notes,
    partsById,
    isViewed,
    reading,
    marks,
    markLines,
    pointer,
    opened,
    userScroll,
    setChoice,
  } = params
  const versions = useRef(new Map<string, [string, number]>())

  useLayoutEffect(() => {
    const v = viewer.current
    if (v === null) return
    const items =
      mode === "file"
        ? buildFileViewerItems({
            taskId,
            file: selectedFile,
            content: source,
            selectedPart,
            rendered,
            notes,
            versions: versions.current,
          })
        : buildDiffViewerItems({
            activeOrder,
            loaded,
            notes,
            isViewed,
            only,
            versions: versions.current,
          })
    v.setItems(items as never)
  }, [
    viewer,
    activeOrder,
    loaded,
    notes,
    isViewed,
    only,
    mode,
    selectedFile,
    selectedPart,
    source,
    rendered,
    taskId,
  ])

  markLines.current = (item, range) => {
    const onMark = marks.current
    if (!onMark) return
    onMark(
      createCodeMark({
        item,
        range,
        reading: reading.current,
        mode,
        source,
        loaded,
        pointer: pointer.current,
        clear: () => viewer.current?.clearSelectedLines(),
      }),
    )
  }

  useEffect(
    () =>
      subscribeScrollTracking({
        viewer: viewer.current,
        state,
        only,
        request,
        partsById,
        opened,
        userScroll,
        setChoice,
      }),
    [viewer, state, only, request, partsById, opened, userScroll, setChoice],
  )

  useEffect(
    () =>
      scrollToTargetItem({
        viewer: viewer.current,
        mode,
        current,
        initialFile,
        explicit,
        request,
        activeOrder,
        loaded,
        source,
        selectedPart,
        selectedFile,
        opened,
        userScroll,
      }),
    [
      viewer,
      activeOrder,
      loaded,
      current,
      request,
      explicit,
      initialFile,
      mode,
      source,
      selectedPart,
      selectedFile,
      opened,
      userScroll,
    ],
  )
}
