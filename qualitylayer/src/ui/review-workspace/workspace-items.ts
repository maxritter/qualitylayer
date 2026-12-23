// Builds CodeView items and code-mark payloads for ReviewWorkspace.

import type { WalkFile } from "../../core/review/walkthrough.ts"
import { type Anchor, lineKey } from "../timeline/FilesChanged.tsx"
import { type LineNote, standsOn } from "./line-notes.ts"
import { type FilePart, fileParts, partAnchor } from "./parts.ts"
import type { ReadingMode } from "./ReadingControls.tsx"
import type { CodeMark } from "./ReviewWorkspace.tsx"
import type { ReviewSource } from "./source.tsx"
import { type FileDiff, lineTextOf, type SelectedRange, type Side } from "./workspace-model.ts"

function nextItemVersion(
  versions: Map<string, [string, number]>,
  key: string,
  signature: string,
): number {
  const known = versions.get(key)
  const version = known === undefined ? 1 : known[0] === signature ? known[1] : known[1] + 1
  versions.set(key, [signature, version])
  return version
}

export function buildFileViewerItems(params: {
  taskId: string
  file: WalkFile | undefined
  content: ReviewSource | undefined
  selectedPart: FilePart | undefined
  rendered: boolean
  notes: ReadonlyMap<string, LineNote[]>
  versions: Map<string, [string, number]>
}): unknown[] {
  const { taskId, file, content, selectedPart, rendered, notes, versions } = params
  if (!file || !content || !selectedPart || rendered) return []
  const annotations = new Map<number, { lineNumber: number }>()
  for (const note of notes.get(file.path) ?? [])
    if (note.side === content.side && standsOn(note, selectedPart))
      annotations.set(note.line, { lineNumber: note.line })
  const signature = JSON.stringify([content.stamp, content.side, [...annotations.keys()]])
  const version = nextItemVersion(versions, `source:${file.path}`, signature)
  return [
    {
      id: selectedPart.id,
      type: "file",
      file: {
        name: file.path,
        contents: content.content,
        cacheKey: JSON.stringify([taskId, file.path, content.stamp, content.side]),
      },
      annotations: [...annotations.values()],
      collapsed: false,
      version,
    },
  ]
}

export function buildDiffViewerItems(params: {
  activeOrder: readonly WalkFile[]
  loaded: ReadonlyMap<string, readonly FileDiff[]>
  notes: ReadonlyMap<string, LineNote[]>
  isViewed: (file: WalkFile) => boolean
  only: boolean
  versions: Map<string, [string, number]>
}): unknown[] {
  const { activeOrder, loaded, notes, isViewed, only, versions } = params
  return activeOrder.flatMap((file) => {
    const parts = fileParts(file)
    return parts.flatMap((item) => {
      const fileDiff = loaded.get(file.path)?.[item.index]
      if (fileDiff === undefined) return []
      const anchors = new Map<string, { side: Side; lineNumber: number }>()
      for (const note of notes.get(file.path) ?? [])
        if (standsOn(note, item))
          anchors.set(lineKey(partAnchor(item, note.side, note.line)), {
            side: note.side === "old" ? "deletions" : "additions",
            lineNumber: note.line,
          })
      const annotations = [...anchors.values()]
      const collapsed = !only && isViewed(file)
      const signature = JSON.stringify([item.stamp, annotations, collapsed])
      const version = nextItemVersion(versions, item.id, signature)
      return [{ id: item.id, type: "diff" as const, fileDiff, annotations, collapsed, version }]
    })
  })
}

export function createCodeMark(params: {
  item: FilePart
  range: SelectedRange
  reading: { mode: ReadingMode; side: Side }
  mode: ReadingMode
  source: ReviewSource | undefined
  loaded: ReadonlyMap<string, readonly FileDiff[]>
  pointer: { x: number; y: number }
  clear: () => void
}): CodeMark {
  const { item, range, reading, mode, source, loaded, pointer, clear } = params
  const sideName =
    reading.mode === "file" ? reading.side : (range.endSide ?? range.side ?? "additions")
  const side: Anchor["side"] = sideName === "deletions" ? "old" : "new"
  const start = Math.min(range.start, range.end)
  const end = Math.max(range.start, range.end)
  const path = item.file.path
  const text = (line: number) =>
    mode === "file" && source?.path === path && source.side === side
      ? (source.content.split("\n")[line - 1] ?? "")
      : lineTextOf(loaded.get(path)?.[item.index], partAnchor(item, side, line))
  const quote = Array.from({ length: Math.min(end - start + 1, 80) }, (_, i) => text(start + i))
    .join("\n")
    .trimEnd()
  return {
    path,
    side,
    start,
    end,
    quote,
    ...(item.stamp ? { stamp: item.stamp } : {}),
    at: { x: pointer.x + 64, y: pointer.y + 14 },
    clear,
  }
}
