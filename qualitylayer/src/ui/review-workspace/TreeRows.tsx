// Row, group, and fold helpers for the Review workspace file tree.

import { cn } from "cn"
import { CheckIcon } from "lucide-react"
import { type KeyboardEvent, type RefObject, useLayoutEffect, useRef, useState } from "react"
import type { WalkFile } from "../../core/review/walkthrough.ts"
import { splitPath } from "../files/changes-card.ts"
import { FileIcon } from "../kit/marks/index.ts"
import { stripInlineCode } from "../step-page/graph-edges.tsx"
import type { rowsOf } from "../timeline/Walkthrough.tsx"
import type { LineCounts } from "./ReviewWorkspace.tsx"

/** The room beside the name a folder needs to be worth showing: about five characters and the slash. */
const MIN_FOLDER_PX = 44

/** What the tree folds until asked: how many there are, whether they are drawn, and the switch. */
export type Fold = { count: number; shown: boolean; toggle: () => void }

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

function TreeName({ path }: { path: string }) {
  const { dir, name } = splitPath(path)
  const parent = dir.split("/").slice(-2, -1)[0] ?? ""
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

const groupName = (group: ReturnType<typeof rowsOf>[number]) =>
  group.n !== null ? `${group.n} · ${stripInlineCode(group.title)}` : group.title

export function TreeGroup({
  group,
  shown,
  activeSlice,
  comments,
  unreadable,
  counts,
  newer,
  onSelectSlice,
  row,
}: {
  group: ReturnType<typeof rowsOf>[number]
  shown: readonly WalkFile[]
  activeSlice?: number | null
  comments: ReadonlyMap<string, number>
  unreadable: readonly string[]
  counts?: LineCounts
  newer: readonly string[]
  onSelectSlice?: (slice: number | null) => void
  row: TreeRowCallbacks
}) {
  if (shown.length === 0) return null
  const scopedSlice = group.n !== null && activeSlice === group.n
  const label = groupName(group)
  return (
    <div className={cn("rw-group", scopedSlice && "scoped")}>
      <div className="rw-gh">
        <ProgressBox
          files={shown}
          isViewed={row.isViewed}
          onViewed={row.onViewed}
          label={`Mark ${label} viewed`}
        />
        {group.n !== null && onSelectSlice ? (
          <button
            type="button"
            className={cn("rw-gh-btn", scopedSlice && "on")}
            title={scopedSlice ? "Show every step" : `Show only ${label}`}
            aria-pressed={scopedSlice}
            onClick={() => onSelectSlice(scopedSlice ? null : group.n)}
          >
            {label}
          </button>
        ) : (
          <span title={label}>{label}</span>
        )}
        <span className="rw-n">
          {shown.filter(row.isViewed).length} of {shown.length}
        </span>
      </div>
      {shown.map((file) => (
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

const plural = (n: number, one: string) => (n === 1 ? `1 ${one}` : `${n} ${one}s`)

/** The tree's last words: the generated files and the task's documents it does not list until asked. */
export function TreeFolds({ generated, documents }: { generated: Fold; documents: Fold }) {
  if (generated.count === 0 && documents.count === 0) return null
  return (
    <div className="rw-tf2">
      {generated.count > 0 ? (
        <span>
          {plural(generated.count, "generated file")} {generated.shown ? "shown" : "folded"} ·{" "}
          <button
            type="button"
            className="rw-lnk"
            aria-label={`${generated.shown ? "Hide" : "Show"} generated files`}
            onClick={generated.toggle}
          >
            {generated.shown ? "Hide" : "Show"}
          </button>
        </span>
      ) : null}
      {documents.count > 0 ? (
        <span>
          The task's documents are {documents.shown ? "shown" : "not shown"} ·{" "}
          <button
            type="button"
            className="rw-lnk"
            aria-label={`${documents.shown ? "Hide" : "Show"} documents`}
            onClick={documents.toggle}
          >
            {documents.shown ? "Hide" : "Show"}
          </button>
        </span>
      ) : null}
    </div>
  )
}

export function handleTreeKeyDown(event: KeyboardEvent<HTMLElement>): void {
  const navKey = ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
  if (!navKey || !(event.target instanceof Element) || !event.target.matches(".rw-file-go")) return
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(".rw-file-go")]
  const at = buttons.indexOf(event.target as HTMLButtonElement)
  const delta = event.key === "ArrowDown" ? 1 : -1
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : Math.max(0, Math.min(buttons.length - 1, at + delta))
  event.preventDefault()
  buttons[next]?.click()
  buttons[next]?.focus()
}
