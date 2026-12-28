// What stands around the diffs of the open code: a step's own head, and where a version is another one.

import type { WalkFile, Walkthrough } from "../../core/review/walkthrough.ts"
import { SliceFlowGraph } from "../steps/verify/SliceFlowGraph.tsx"
import type { ReviewFileGroups } from "../timeline/Walkthrough.tsx"
import { type FileFacts, whyOf } from "./details.ts"
import { FileHeader, type ShownAt } from "./FileHeader.tsx"
import { newerCount } from "./freshness.ts"
import type { FilePart } from "./parts.ts"
import { ReadStatus } from "./ReadStatus.tsx"
import type { Fresh } from "./ReviewWorkspace.tsx"
import type { MarkdownMode, ReadingMode } from "./reading.ts"
import { SliceBanner } from "./SliceBanner.tsx"
import { type ReviewSource, SourceMarkdown } from "./source.tsx"

export function WorkspaceMainBody({
  showDiagrams,
  view,
  fresh,
  shownOf,
  activeSliceObj,
  activeSliceFiles,
  activeSlice,
  selectedFile,
  selectedParts,
  selectedPart,
  current,
  missing,
  orderCount,
  activeOrderCount,
  state,
  mode,
  source,
  rendered,
  loadedCount,
  hasCurrentLoaded,
  errors,
  facts,
  titles,
  isViewed,
  setFilesViewed,
  setFileViewed,
  setActiveSlice,
  selectSlice,
  setVersionChoice,
  retryDiffs,
  setMode,
  setFormat,
}: {
  showDiagrams: boolean
  view: ReviewFileGroups & Pick<Partial<Walkthrough>, "columns" | "rounds">
  fresh: Fresh
  /** The way back to the part of the page that shows a file; undefined for a file none names. */
  shownOf: (path: string) => ShownAt | undefined
  activeSliceObj: ReviewFileGroups["slices"][number] | null
  activeSliceFiles: WalkFile[]
  activeSlice: number | null
  selectedFile: WalkFile | undefined
  selectedParts: readonly FilePart[]
  selectedPart: FilePart | undefined
  current: string | null
  missing: string | null
  orderCount: number
  activeOrderCount: number
  state: "loading" | "ready" | "failed"
  mode: ReadingMode
  source: { source: ReviewSource | undefined; error: string | undefined; retry: () => void }
  rendered: boolean
  loadedCount: number
  hasCurrentLoaded: boolean
  errors: ReadonlyMap<string, string>
  facts: ReadonlyMap<string, FileFacts>
  titles: ReadonlyMap<string, string>
  isViewed: (file: WalkFile) => boolean
  setFilesViewed: (files: readonly WalkFile[], on: boolean) => void
  setFileViewed: (file: WalkFile, on: boolean) => void
  setActiveSlice: (slice: number | null) => void
  selectSlice: (slice: number | null, file?: string | null) => void
  setVersionChoice: (choice: { path: string; stamp: string }) => void
  retryDiffs: (paths: readonly string[]) => void
  setMode: (mode: ReadingMode) => void
  setFormat: (format: MarkdownMode) => void
}) {
  const activeDiff = !showDiagrams && mode === "diff" && current !== null
  const readingCurrentDiff =
    activeDiff && loadedCount > 0 && !errors.has(current) && !hasCurrentLoaded
  const historyNote =
    view.changeScope?.history === "registered"
      ? "Historical registered changes. These patches were recorded before the branch was rewritten."
      : "Registered patches are unavailable. Open Details for the missing commits."

  return (
    <>
      {showDiagrams ? (
        <div className="rw-diagrams-pane" data-testid="review-diagrams-pane">
          <SliceFlowGraph
            walk={{ slices: view.slices, columns: view.columns }}
            isViewed={isViewed}
            initialSlice={activeSliceObj?.n ?? null}
            onOpenSlice={(slice, file) => selectSlice(slice, file)}
          />
        </div>
      ) : null}
      {!showDiagrams && activeSliceObj !== null ? (
        <SliceBanner
          slice={activeSliceObj}
          viewed={activeSliceFiles.filter(isViewed).length}
          total={activeSliceFiles.length}
          scoped={activeSlice !== null}
          onMarkViewed={(on) => setFilesViewed(activeSliceFiles, on)}
          onClearScope={() => setActiveSlice(null)}
        />
      ) : null}
      {view.changeScope?.history ? (
        <p className="rw-note rw-note-changed" role="status">
          {historyNote}
        </p>
      ) : null}
      {selectedFile?.current === "changed" && newerCount(fresh.newer) === 0 ? (
        <p className="rw-note rw-note-changed" role="status">
          This file changed. You're viewing an earlier version.
        </p>
      ) : null}
      {mode === "file" && selectedParts.length > 1 ? (
        <label className="rw-version">
          Version{" "}
          <select
            aria-label="File version"
            value={selectedPart?.stamp ?? ""}
            onChange={(event) => {
              if (current) setVersionChoice({ path: current, stamp: event.target.value })
            }}
          >
            {selectedParts.map((item) => (
              <option key={item.id} value={item.stamp}>
                {item.part?.label ?? "File"}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {!showDiagrams ? (
        <ReadStatus
          missing={missing}
          empty={orderCount === 0}
          state={state}
          mode={mode}
          source={{
            ready: source.source !== undefined,
            error: source.error,
            retry: source.retry,
          }}
          current={current}
          count={activeOrderCount}
          loaded={loadedCount}
          errors={errors}
          retry={retryDiffs}
          onDiff={() => setMode("diff")}
        />
      ) : null}
      {readingCurrentDiff ? (
        <p role="status" className="rw-note">
          Reading {current}…
        </p>
      ) : null}
      {!showDiagrams && rendered && source.source && selectedFile ? (
        <>
          <FileHeader
            file={selectedFile}
            why={whyOf(selectedFile, facts.get(selectedFile.path), titles)}
            shown={shownOf(selectedFile.path)}
            controls={
              <label className="rw-viewed">
                <input
                  type="checkbox"
                  checked={isViewed(selectedFile)}
                  onChange={(event) => setFileViewed(selectedFile, event.target.checked)}
                />
                Viewed
              </label>
            }
          />
          <SourceMarkdown content={source.source.content} onSource={() => setFormat("source")} />
        </>
      ) : null}
    </>
  )
}
