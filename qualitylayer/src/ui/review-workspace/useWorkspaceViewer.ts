// Manages the CodeView instance lifecycle and options for ReviewWorkspace.

import { type MutableRefObject, useCallback, useEffect, useRef, useState } from "react"
import { HEADER_PX } from "./FileHeader.tsx"
import { type DiffsModule, diffsViewer } from "./load.ts"
import type { FilePart } from "./parts.ts"
import type { CodeMark } from "./ReviewWorkspace.tsx"
import type { ReadingMode } from "./reading.ts"
import {
  darkNow,
  type SelectedRange,
  type Side,
  type Slot,
  slotKey,
  type Viewer,
} from "./workspace-model.ts"

export type ChoiceState = { request: string; path: string; only: boolean }

// The bundled Pierre pair emits these token colours in the viewer's shadow root.
// Keep the rules static. Files supply only validated hex values via inherited variables.
const codeColours = `
  [data-line] span[style*="#ff678d" i], [data-line] span[style*="#d32a61" i] {
    color:var(--ql-code-keyword, light-dark(#d32a61,#ff678d));
  }
  [data-line] span[style*="#5ecc71" i], [data-line] span[style*="#199f43" i] {
    color:var(--ql-code-string, light-dark(#199f43,#5ecc71));
  }
  [data-line] span[style*="#737373" i] {
    color:var(--ql-code-comment, #737373);
  }
  [data-diffs], [data-file], [data-diff] {
    --diffs-bg:var(--ql-bg);
    --diffs-fg:var(--ql-text);
    --diffs-light:var(--ql-text);
    --diffs-dark:var(--ql-text);
  }
`

function createViewerOptions(params: {
  splitView: boolean
  slot: (key: string) => HTMLElement
  partsById: ReadonlyMap<string, FilePart>
  reading: MutableRefObject<{ mode: ReadingMode; rendered: boolean; side: Side }>
  marks: MutableRefObject<((mark: CodeMark) => void) | undefined>
  markLines: MutableRefObject<(item: FilePart, range: SelectedRange) => void>
}) {
  const { splitView, slot, partsById, reading, marks, markLines } = params
  return {
    theme: { light: "pierre-light", dark: "pierre-dark" },
    unsafeCSS: codeColours,
    themeType: darkNow() ? ("dark" as const) : ("light" as const),
    diffStyle: splitView ? ("split" as const) : ("unified" as const),
    overflow: splitView ? ("wrap" as const) : ("scroll" as const),
    lineDiffType: "word-alt" as const,
    hunkSeparators: "line-info-basic" as const,
    stickyHeaders: true,
    lineHoverHighlight: "both" as const,
    enableLineSelection: marks.current !== undefined,
    onLineSelectionEnd: (range: SelectedRange | null, ctx: { item: { id: string } }) => {
      if (range === null || reading.current.rendered) return
      const item = partsById.get(ctx.item.id)
      if (item) markLines.current(item, range)
    },
    layout: { paddingTop: 12, paddingBottom: 24, gap: 12 },
    renderAnnotation: (a: { side?: Side; lineNumber: number }, ctx: { item: { id: string } }) =>
      slot(slotKey(ctx.item.id, a.side ?? reading.current.side, a.lineNumber)),
    itemMetrics: { diffHeaderHeight: HEADER_PX },
    renderCustomHeader: (_f: unknown, ctx: { item: { id: string } }) => slot(`hdr|${ctx.item.id}`),
  }
}

function mountViewer(params: {
  host: MutableRefObject<HTMLDivElement | null>
  viewer: MutableRefObject<Viewer | null>
  parseRef: MutableRefObject<DiffsModule["parsePatchFiles"] | null>
  first: MutableRefObject<{ options: (splitView: boolean) => unknown; split: boolean }>
  setState: (state: "loading" | "ready" | "failed") => void
}): () => void {
  const { host, viewer, parseRef, first, setState } = params
  let live = true
  let created: Viewer | null = null
  diffsViewer()
    .then(({ lib, pool }) => {
      if (!live || host.current === null) return
      // As it is now: the width may have been measured while the viewer loaded.
      const at = first.current
      created = new lib.CodeView(at.options(at.split) as never, pool)
      created.setup(host.current)
      viewer.current = created
      parseRef.current = lib.parsePatchFiles
      setState("ready")
    })
    .catch(() => {
      if (live) setState("failed")
    })
  const watch = new MutationObserver(() => {
    const now = first.current
    viewer.current?.setOptions(now.options(now.split) as never)
  })
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  return () => {
    live = false
    watch.disconnect()
    created?.cleanUp()
    viewer.current = null
  }
}

export function useViewerInstance(params: {
  split: boolean
  partsById: ReadonlyMap<string, FilePart>
  reading: MutableRefObject<{ mode: ReadingMode; rendered: boolean; side: Side }>
  marks: MutableRefObject<((mark: CodeMark) => void) | undefined>
  markLines: MutableRefObject<(item: FilePart, range: SelectedRange) => void>
}) {
  const { split, partsById, reading, marks, markLines } = params
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading")
  const [slots, setSlots] = useState<readonly Slot[]>([])
  const host = useRef<HTMLDivElement>(null)
  const viewer = useRef<Viewer | null>(null)
  const parseRef = useRef<DiffsModule["parsePatchFiles"] | null>(null)
  const made = useRef(new Map<string, HTMLElement>())

  const slot = useCallback((key: string) => {
    const known = made.current.get(key)
    if (known !== undefined) return known
    const el = document.createElement("div")
    el.className = key.startsWith("hdr|") ? "rw-fh-slot" : "rw-slot"
    made.current.set(key, el)
    queueMicrotask(() => setSlots([...made.current].map(([k, e]) => ({ key: k, el: e }))))
    return el
  }, [])

  const options = useCallback(
    (splitView: boolean) =>
      createViewerOptions({ splitView, slot, partsById, reading, marks, markLines }),
    [slot, partsById, reading, marks, markLines],
  )

  const first = useRef({ options, split })
  first.current = { options, split }

  useEffect(() => mountViewer({ host, viewer, parseRef, first, setState }), [])

  useEffect(() => {
    viewer.current?.setOptions(options(split) as never)
  }, [split, options])

  return { state, slots, host, viewer, parseRef }
}
