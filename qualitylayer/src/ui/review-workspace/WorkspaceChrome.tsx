// What stands around the diffs of the open code: where a version is another one, and what is being read.

import type { WalkFile } from "../../core/review/walkthrough.ts"
import type { CodeChange } from "./code-change.ts"
import { FileHeader, noteOfPart, type ShownAt } from "./FileHeader.tsx"
import { newerCount } from "./freshness.ts"
import type { FilePart } from "./parts.ts"
import { ReadStatus } from "./ReadStatus.tsx"
import type { Fresh } from "./ReviewWorkspace.tsx"
import type { MarkdownMode, ReadingMode } from "./reading.ts"
import { type ReviewSource, SourceMarkdown } from "./source.tsx"

export function WorkspaceMainBody({
  view,
  fresh,
  shownOf,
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
  isViewed,
  setFileViewed,
  setVersionChoice,
  retryDiffs,
  setMode,
  setFormat,
}: {
  view: CodeChange
  fresh: Fresh
  /** The way back to the part of the page that shows a file; undefined for a file none names. */
  shownOf: (path: string) => ShownAt | undefined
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
  isViewed: (file: WalkFile) => boolean
  setFileViewed: (file: WalkFile, on: boolean) => void
  setVersionChoice: (choice: { path: string; stamp: string }) => void
  retryDiffs: (paths: readonly string[]) => void
  setMode: (mode: ReadingMode) => void
  setFormat: (format: MarkdownMode) => void
}) {
  const currentSettled = current === null || hasCurrentLoaded || errors.has(current)
  const readingCurrentDiff = mode === "diff" && loadedCount > 0 && !currentSettled
  const historyNote =
    view.changeScope?.history === "registered"
      ? "Historical registered changes. These patches were recorded before the branch was rewritten."
      : "Registered patches are unavailable. Open Details for the missing commits."

  return (
    <>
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
      {readingCurrentDiff ? (
        <p role="status" className="rw-note">
          Reading {current}…
        </p>
      ) : null}
      {rendered && source.source && selectedFile ? (
        <>
          <FileHeader
            file={selectedFile}
            note={noteOfPart({ file: selectedFile })}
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
