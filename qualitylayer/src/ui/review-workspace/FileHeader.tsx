// A file's header in the Review workspace (App Model, review workspace): the file's mark, its path, its
// counts and tags on the first line with Open, a line to comment on and Viewed at the end, and under it
// Why it changed: the cards that wrote the file. Drawn into the viewer's custom header, so the height
// is fixed (HEADER_PX) and the viewer lays the files out by it.

import { ChevronRightIcon } from "lucide-react"
import type { ReactNode } from "react"
import { isGeneratedPath } from "../../core/review/generated.ts"
import type { WalkFile } from "../../core/review/walkthrough.ts"
import { splitPath } from "../files/changes-card.ts"
import { FileIcon } from "../kit/marks/index.ts"
import { stripInlineCode } from "../step-page/graph-edges.tsx"
import { kindWord, type Why } from "./details.ts"

/** The header's height: its line of 44 px and the Why it changed bar of 30 px (workspace.css). */
export const HEADER_PX = 74

/** Where the page shows what this file does, and the words for it. */
export type ShownAt = { words: string; open: () => void }

export function FileHeader({
  file,
  why,
  shown,
  controls,
}: {
  file: WalkFile
  why: Why
  shown?: ShownAt | undefined
  /** Open, the line to comment on and Viewed, at the end of the first line. */
  controls: ReactNode
}) {
  const { dir, name } = splitPath(file.path)
  const kind = kindWord(file)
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
        {kind !== "" ? <span className="rw-tag">{kind}</span> : null}
        {isGeneratedPath(file.path) ? <span className="rw-tag">generated</span> : null}
        {shown !== undefined ? (
          <button type="button" className="rw-tag pass rw-shown" onClick={shown.open}>
            <span className="truncate">{shown.words}</span>
            <ChevronRightIcon size={12} aria-hidden="true" />
          </button>
        ) : null}
        <span className="rw-sp" />
        {controls}
      </div>
      <div className="rw-fwhy">
        <b>Why it changed</b>
        <span className="rw-fwhy-t">
          {why.tasks.map((t, i) => (
            <span key={t.id}>
              {i > 0 ? " · " : ""}
              {stripInlineCode(t.title) || t.id}
            </span>
          ))}
          {why.note !== "" ? (
            <span className="dim">
              {why.tasks.length > 0 ? " · " : ""}
              {why.note}
            </span>
          ) : null}
        </span>
      </div>
    </div>
  )
}
