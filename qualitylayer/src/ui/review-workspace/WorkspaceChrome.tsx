// Header, footer, and main status chrome for ReviewWorkspace.

import { XIcon } from "lucide-react"
import type { WalkFile, Walkthrough } from "../../core/review/walkthrough.ts"
import { SliceFlowGraph } from "../steps/verify/SliceFlowGraph.tsx"
import type { ReviewFileGroups } from "../timeline/Walkthrough.tsx"
import { Switch, type SwitchWord } from "./CodeSwitch.tsx"
import { type FileFacts, whyOf } from "./details.ts"
import { FileHeader, type ShownAt } from "./FileHeader.tsx"
import { newerCount } from "./freshness.ts"
import type { FilePart } from "./parts.ts"
import type { MarkdownMode, ReadingMode } from "./ReadingControls.tsx"
import { ReadStatus } from "./ReadStatus.tsx"
import type { Fresh } from "./ReviewWorkspace.tsx"
import { SliceBanner } from "./SliceBanner.tsx"
import { type ReviewSource, SourceMarkdown } from "./source.tsx"

/**
 * Leaves the viewer, at the right end of the header after the viewed count. It is the header's filled
 * button; while a decision waits, Finish code review holds that place instead.
 */
export function ExitButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="rw-btn primary" onClick={onClick}>
      <XIcon className="size-3.5" aria-hidden="true" />
      Exit
    </button>
  )
}

export function WorkspaceHeader({
  title,
  word,
  read,
  total,
  deciding,
  mine,
  onClose,
}: {
  title: string
  word: SwitchWord
  read: number
  total: number
  deciding: boolean
  mine: number
  onClose: () => void
}) {
  const pct = total === 0 ? 0 : Math.round((read / total) * 100)
  return (
    <header className="rw-top">
      <span className="rw-crumb dim">{title}</span>
      <Switch word={word} files={total} side="code" onPage={onClose} />
      <span className="rw-sp" />
      <span className="rw-prog" data-testid="review-progress">
        {read} of {total} viewed
        <i aria-hidden="true">
          <b style={{ width: `${pct}%` }} />
        </i>
      </span>
      {deciding ? (
        <button type="button" className="rw-btn primary" onClick={onClose}>
          Finish code review{mine > 0 ? ` · ${mine} ${mine === 1 ? "request" : "requests"}` : ""}
        </button>
      ) : (
        <ExitButton onClick={onClose} />
      )}
    </header>
  )
}

/** While agents write: what is open stays as it was opened until the person asks for the newest. */
function NewerNote({ fresh }: { fresh: Fresh }) {
  const count = newerCount(fresh.newer)
  if (count === 0) return null
  return (
    <p className="rw-newer" role="status" data-testid="newer-version">
      Newer version of {count === 1 ? "1 file" : `${count} files`} ·{" "}
      <button type="button" className="rw-lnk" onClick={fresh.showNewest}>
        Show newest
      </button>
    </p>
  )
}

export function WorkspaceFooter({ mine }: { mine: number }) {
  const changeRequestLine =
    mine > 0
      ? `${mine === 1 ? "1 change request goes" : `${mine} change requests go`} with your decision`
      : ""
  return (
    <footer className="rw-foot">
      <span className="rw-keys">
        <span>
          In the file tree: <kbd>↑</kbd>
          <kbd>↓</kbd> files
        </span>
        <span>
          <kbd>Esc</kbd> exit
        </span>
      </span>
      <span className="rw-sp" />
      <span>{changeRequestLine}</span>
    </footer>
  )
}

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
      <NewerNote fresh={fresh} />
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
