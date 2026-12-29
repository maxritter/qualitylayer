// Row, group, and fold helpers for the Review workspace file tree.

import { cn } from "cn"
import { CheckIcon } from "lucide-react"
import { type KeyboardEvent, type RefObject, useLayoutEffect, useRef, useState } from "react"
import type { WalkFile } from "../../core/review/walkthrough.ts"
import { splitPath } from "../files/changes-card.ts"
import { FileIcon } from "../kit/marks/index.ts"
import type { LineCounts } from "./ReviewWorkspace.tsx"

/** The room beside the name a folder needs to be worth showing: about five characters and the slash. */
const MIN_FOLDER_PX = 44

export type TreeRowCallbacks = {
  current: string | null
  isViewed: (file: WalkFile) => boolean
  onGo: (path: string) => void
  onViewed?: (files: readonly WalkFile[], on: boolean) => void
}

function useRoomForFolder(box: RefObject<HTMLElement | null>): boolean {
  const [room, setRoom] = useState(true)
  useLayoutEffect(() => {
    const row = box.current
    if (row === null || typeof ResizeObserver === "undefined") return
    const measure = () => {
      if (row.clientWidth === 0) return
      const [mark, , base] = Array.from(row.children) as HTMLElement[]
      const gap = Number.parseFloat(getComputedStyle(row).columnGap) || 0
      const free =
        row.clientWidth - (mark?.offsetWidth ?? 0) - (base?.offsetWidth ?? 0) - 2 * gap - 1
      setRoom(free >= MIN_FOLDER_PX)
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(row)
    return () => watch.disconnect()
  }, [box])
  return room
}

/** Folders many packages have: the one above says which it is. */
const SHARED_FOLDER = /^(src|lib|tests?|bench)$/

/** The folder a row names beside its file: the last one, and the one above where that says too little. */
function folderOf(dir: string): string {
  const [above, last = ""] = ["", ...dir.split("/").filter(Boolean)].slice(-2)
  return above && SHARED_FOLDER.test(last) ? `${above}/${last}` : last
}

function TreeName({ path }: { path: string }) {
  const { dir, name } = splitPath(path)
  const parent = folderOf(dir)
  const box = useRef<HTMLSpanElement>(null)
  const room = useRoomForFolder(box)
  return (
    <span ref={box} className="rw-nm">
      <FileIcon path={path} size={13} />
      <span className="rw-dir" hidden={parent === "" || !room}>
        {parent}/
      </span>
      <span className="rw-base">{name}</span>
    </span>
  )
}

function ViewedBox({ on }: { on: boolean }) {
  return (
    <span className={cn("rw-vb", on && "on")} aria-hidden="true">
      {on ? <CheckIcon className="size-2.5" strokeWidth={3} /> : null}
    </span>
  )
}

function ProgressBox({
  files,
  isViewed,
  onViewed,
  label,
}: Pick<TreeRowCallbacks, "isViewed" | "onViewed"> & {
  files: readonly WalkFile[]
  label: string
}) {
  const checked = files.length > 0 && files.every(isViewed)
  const some = files.some(isViewed)
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      ref={(node) => {
        if (node) node.indeterminate = some && !checked
      }}
      onChange={(event) => onViewed?.(files, event.target.checked)}
    />
  )
}

/** Files with a finding that needs the person, above every group. */
export function LookFirst({
  rows,
  files,
  current,
  isViewed,
  onGo,
}: TreeRowCallbacks & { rows: readonly [string, number][]; files: ReadonlyMap<string, WalkFile> }) {
  return (
    <div className="rw-group">
      <div className="rw-gh look">
        <span>Look first</span>
        <span className="rw-n">{rows.reduce((n, [, count]) => n + count, 0)}</span>
      </div>
      {rows.map(([path, count]) => {
        const file = files.get(path)
        const viewed = file !== undefined && isViewed(file)
        return (
          <button
            key={`look:${path}`}
            type="button"
            className={cn("rw-row", path === current && "on", viewed && "viewed")}
            title={`${path}: ${count === 1 ? "a finding needs you" : `${count} findings need you`}`}
            onClick={() => onGo(path)}
          >
            <ViewedBox on={viewed} />
            <TreeName path={path} />
            <span className="rw-ct">
              <span className="rw-cdot need">{count}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

function FileRow({
  file,
  notes,
  unread,
  newer,
  current,
  isViewed,
  onGo,
  onViewed,
}: TreeRowCallbacks & { file: WalkFile; notes: number; unread: boolean; newer: boolean }) {
  return (
    <div
      className={cn("rw-row", file.path === current && "on", isViewed(file) && "viewed")}
      data-path={file.path}
    >
      <ProgressBox
        files={[file]}
        isViewed={isViewed}
        onViewed={onViewed}
        label={`Mark ${file.path} viewed`}
      />
      <button
        type="button"
        className="rw-file-go"
        aria-current={file.path === current ? "true" : undefined}
        onClick={() => onGo(file.path)}
        title={file.path}
      >
        <TreeName path={file.path} />
        <span className="rw-ct">
          {newer ? (
            <span className="rw-new" title="A newer version is there">
              <span className="sr-only">Newer version</span>
            </span>
          ) : null}
          {notes > 0 ? <span className="rw-cdot">{notes}</span> : null}
          {unread ? <span className="rw-bad">unavailable</span> : null}
          {file.additions !== null ? <span className="plus">+{file.additions}</span> : null}
          {file.deletions !== null && file.deletions > 0 ? (
            <span className="minus">−{file.deletions}</span>
          ) : null}
        </span>
      </button>
    </div>
  )
}

export function TreeFiles({
  headed,
  files,
  comments,
  unreadable,
  counts,
  newer,
  row,
}: {
  /** Its name stands above it, where the files to look at first come before. */
  headed: boolean
  files: readonly WalkFile[]
  comments: ReadonlyMap<string, number>
  unreadable: readonly string[]
  counts?: LineCounts
  newer: readonly string[]
  row: TreeRowCallbacks
}) {
  if (files.length === 0) return null
  return (
    <div className="rw-group">
      {headed ? (
        <div className="rw-gh">
          <ProgressBox
            files={files}
            isViewed={row.isViewed}
            onViewed={row.onViewed}
            label="Mark changed files viewed"
          />
          <span>Changed files</span>
          <span className="rw-n">
            {files.filter(row.isViewed).length} of {files.length}
          </span>
        </div>
      ) : null}
      {files.map((file) => (
        <FileRow
          key={file.path}
          file={file.additions === null ? { ...file, ...counts?.get(file.path) } : file}
          newer={newer.includes(file.path)}
          notes={comments.get(file.path) ?? 0}
          unread={unreadable.includes(file.path)}
          {...row}
        />
      ))}
    </div>
  )
}

/** The row a key leads to; the arrows stop at either end. */
function nextRow(key: string, at: number, last: number): number {
  if (key === "Home") return 0
  if (key === "End") return last
  return Math.max(0, Math.min(last, at + (key === "ArrowDown" ? 1 : -1)))
}

export function handleTreeKeyDown(event: KeyboardEvent<HTMLElement>): void {
  const navKey = ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
  if (!navKey || !(event.target instanceof Element) || !event.target.matches(".rw-file-go")) return
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(".rw-file-go")]
  const at = buttons.indexOf(event.target as HTMLButtonElement)
  event.preventDefault()
  const next = buttons[nextRow(event.key, at, buttons.length - 1)]
  next?.click()
  next?.focus()
}
