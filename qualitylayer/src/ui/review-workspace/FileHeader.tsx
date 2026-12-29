// A file's header in the Review workspace (App Model, review workspace): the file's mark, its path, its
// counts, tags and a quiet note, with Open, a line to comment on and Viewed at the end. Drawn into the
// viewer's custom header, so the height is fixed (HEADER_PX) and the viewer lays the files out by it.

import { AppWindowIcon, ChevronRightIcon } from "lucide-react"
import type { ReactNode } from "react"
import { isGeneratedPath } from "../../core/review/generated.ts"
import type { WalkFile } from "../../core/review/walkthrough.ts"
import { splitPath } from "../files/changes-card.ts"
import { FileIcon } from "../kit/marks/index.ts"
import type { FilePart } from "./parts.ts"

/** The header's height (`.rw-fh-line`, workspace.css). */
export const HEADER_PX = 44

/** Where the page shows what this file does, and the words for it. */
export type ShownAt = { words: string; open: () => void }

/** The tag words a file's status earns: a plain modification has none. */
const KIND_WORDS: Partial<Record<string, string>> = { A: "new", D: "deleted", R: "renamed" }

/** Where a file's text was recorded says nothing of the change; one version of several is named. */
const WHOLE = ["Working tree", "All edits"]

/** What a file says of itself, then the commit or edit this version of it is. */
export function noteOfPart({ file, part }: Pick<FilePart, "file" | "part">): string {
  const version =
    part === undefined || WHOLE.includes(part.label)
      ? ""
      : part.kind === "commit"
        ? `commit ${part.label}`
        : part.label.toLowerCase()
  const untraced = file.untraced
    ? "Changed while this task was built, for example by a command"
    : ""
  return [untraced, version].filter((words) => words !== "").join(" · ")
}

export function FileHeader({
  file,
  note,
  shown,
  controls,
}: {
  file: WalkFile
  /** Quiet words behind the counts; empty for most files. */
  note: string
  shown?: ShownAt | undefined
  /** Open, the line to comment on and Viewed, at the end of the first line. */
  controls: ReactNode
}) {
  const { dir, name } = splitPath(file.path)
  const kind = KIND_WORDS[file.status]
  return (
    <div className="rw-fh">
      <div className="rw-fh-line">
        <FileIcon path={file.path} size={14} />
        <span className="rw-path" title={file.path}>
          {file.from !== undefined ? <span className="dim">{file.from} → </span> : null}
          {dir === "" ? null : (
            <span className="dim rw-path-dir">
              <span>{dir.replace(/\/$/, "")}</span>/
            </span>
          )}
          <b>{name}</b>
        </span>
        <span className="rw-stat">
          {file.additions !== null ? <span className="plus">+{file.additions}</span> : null}
          {file.deletions !== null && file.deletions > 0 ? (
            <span className="minus">−{file.deletions}</span>
          ) : null}
        </span>
        {kind !== undefined ? <span className="rw-tag">{kind}</span> : null}
        {isGeneratedPath(file.path) ? <span className="rw-tag">generated</span> : null}
        {shown !== undefined ? (
          <button
            type="button"
            className="rw-tag pass rw-shown"
            aria-label={shown.words}
            title={shown.words}
            onClick={shown.open}
          >
            <AppWindowIcon size={12} aria-hidden="true" />
            <span className="truncate">{shown.words}</span>
            <ChevronRightIcon size={12} aria-hidden="true" />
          </button>
        ) : null}
        {note !== "" ? (
          <span className="rw-fnote dim" title={note}>
            {note}
          </span>
        ) : null}
        <span className="rw-sp" />
        {controls}
      </div>
    </div>
  )
}
