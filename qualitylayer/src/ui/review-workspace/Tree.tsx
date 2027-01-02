// The Review workspace's tree: the change's files by path, each with its mark, the folder it is in, its
// name and its counts. Files with a finding that needs the person come first. A filter narrows the
// list by words in a path.

import {
  CheckCheckIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  RotateCcwIcon,
  SearchIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import type { WalkFile } from "../../core/review/walkthrough.ts"
import { splitPath } from "../files/changes-card.ts"
import { Resizer } from "../Resizer.tsx"
import { FILES_MAX_PX, FILES_MIN_PX, FILES_RAIL_PX, type FilesColumn } from "./code-window.ts"
import type { LineCounts } from "./ReviewWorkspace.tsx"
import { type Fold, TreeFolds } from "./TreeFolds.tsx"
import { handleTreeKeyDown, LookFirst, TreeFiles, type TreeRowCallbacks } from "./TreeRows.tsx"

export type { Fold } from "./TreeFolds.tsx"

const TREE_MIN_PX = 288
const TREE_MAX_PX = 420
/** What a row holds besides the name: the check, the mark, the counts, the gaps and the scroll bar. */
const ROW_CHROME_PX = 170
/** The advance of one character of the tree's 12 px mono face. */
const MONO_PX = 7.2

/**
 * The width of the tree: its usual 288 px, wider when the longest file name needs it so that every name
 * is shown whole, up to a limit; a window too narrow for any tree hides it (workspace.css).
 */
export function treeWidth(paths: Iterable<string>): number {
  let longest = 0
  for (const path of paths) longest = Math.max(longest, splitPath(path).name.length)
  const needed = Math.ceil(ROW_CHROME_PX + longest * MONO_PX)
  return Math.min(TREE_MAX_PX, Math.max(TREE_MIN_PX, needed))
}

export type TreeProps = {
  column: FilesColumn
  /** Only some files of the change are listed: whose they are, and the way to all of them. */
  among?: { title: string; onAll: () => void } | undefined
  /** Files with findings that need the person, with how many each has. */
  lookFirst: readonly [string, number][]
  files: ReadonlyMap<string, WalkFile>
  /** How many comments each file holds. */
  comments: ReadonlyMap<string, number>
  unreadable: readonly string[]
  /** Lines added and removed, where a file's list entry has no counts of its own. */
  counts?: LineCounts
  /** Files with a newer version than the one shown. */
  newer?: readonly string[]
  /** The generated files, folded until the person asks. */
  fold?: Fold
  details?: ReactNode
} & TreeRowCallbacks

function FilesList({
  column,
  among,
  lookFirst,
  files,
  comments,
  unreadable,
  counts,
  newer = [],
  fold,
  details,
  ...row
}: TreeProps) {
  const [filter, setFilter] = useState("")
  const words = filter.trim().toLowerCase()
  const matches = (path: string) => words === "" || path.toLowerCase().includes(words)
  const look = lookFirst.filter(([path]) => matches(path))
  const scoped = [...files.values()].filter((file) => matches(file.path))
  const tree = useRef<HTMLElement | null>(null)
  // The file being read stays in sight here too, also when a part of the page opened it far down.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another current file is what moves it
  useEffect(() => {
    tree.current?.querySelector("[aria-current]")?.scrollIntoView?.({ block: "nearest" })
  }, [row.current])

  return (
    <nav ref={tree} className="rw-tree" aria-label="Changed files" onKeyDown={handleTreeKeyDown}>
      <div className="rw-tree-top">
        {files.size > 0 ? (
          <label className="rw-filter">
            <SearchIcon className="size-3.5" aria-hidden="true" />
            <input
              type="search"
              placeholder="Filter files"
              aria-label="Filter files"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </label>
        ) : null}
        <button
          type="button"
          className="tb-ic"
          aria-label="Hide the files"
          title="Hide the files"
          onClick={() => column.show(false)}
        >
          <PanelLeftCloseIcon size={16} aria-hidden="true" />
        </button>
      </div>
      {among ? (
        <p className="rw-among" data-testid="code-among">
          <span title={among.title}>{among.title || "One slice"}</span>
          <button type="button" className="rw-lnk" onClick={among.onAll}>
            All files
          </button>
        </p>
      ) : null}
      <fieldset
        className="rw-bulk"
        aria-label={words ? "Filtered file progress" : "All file progress"}
      >
        <button
          type="button"
          className="rw-lnk"
          disabled={scoped.length === 0 || scoped.every(row.isViewed)}
          onClick={() => row.onViewed?.(scoped, true)}
        >
          <CheckCheckIcon size={13} aria-hidden="true" />
          {words ? "Mark filtered files viewed" : "Mark all viewed"}
        </button>
        <button
          type="button"
          className="rw-lnk"
          disabled={!scoped.some(row.isViewed)}
          onClick={() => row.onViewed?.(scoped, false)}
        >
          <RotateCcwIcon size={13} aria-hidden="true" />
          {words ? "Reset filtered files" : "Reset viewed"}
        </button>
      </fieldset>
      {look.length > 0 ? <LookFirst rows={look} files={files} {...row} /> : null}
      <TreeFiles
        headed={look.length > 0}
        files={scoped}
        comments={comments}
        unreadable={unreadable}
        counts={counts}
        newer={newer}
        row={row}
      />
      {words !== "" && ![...files.keys()].some(matches) ? (
        <p className="rw-none">No changed file matches “{filter}”.</p>
      ) : null}
      {fold !== undefined ? <TreeFolds {...fold} /> : null}
      {details}
    </nav>
  )
}

/** The column of the files: its edge drags it wider or narrower, and folded away it leaves a button. */
export function Tree(props: TreeProps) {
  const { column } = props
  return (
    <div className="rw-tree-col">
      {column.open ? (
        <FilesList {...props} />
      ) : (
        <div className="rw-tree rw-tree-rail">
          <button
            type="button"
            className="tb-ic"
            aria-label="Show the files"
            title="Show the files"
            onClick={() => column.show(true)}
          >
            <PanelLeftOpenIcon size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      <Resizer
        side="right"
        label="Resize the files"
        width={column.open ? column.width : FILES_RAIL_PX}
        expandedWidth={column.width}
        collapsed={!column.open}
        min={FILES_MIN_PX}
        max={FILES_MAX_PX}
        onResize={column.resize}
        onReset={column.reset}
        onCollapse={() => column.show(false)}
        onExpand={() => column.show(true)}
      />
    </div>
  )
}
