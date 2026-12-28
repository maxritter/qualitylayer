// The head of one project in the Artifacts list: its fold, its counts, New artifact and its menu. It
// drags by the whole head, and ⌥↑/⌥↓ move the project whose fold (or, without artifacts, menu) has
// the focus.

import { cn } from "cn"
import {
  ChevronRightIcon,
  EllipsisIcon,
  EyeOffIcon,
  GitBranchIcon,
  GripVerticalIcon,
  LayersIcon,
  PlusIcon,
  ShapesIcon,
} from "lucide-react"
import { agoPhrase } from "../hooks.ts"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import type { DragHandle } from "../sidebar/use-project-order.ts"
import type { LibraryGroup, LibraryView } from "./model.ts"

export type ProjectMenuOpener = (projectId: string, event: React.MouseEvent) => void

const words = (n: number) => `${n} ${n === 1 ? "artifact" : "artifacts"}`

/** A group's count as a mark and a number; its sentence is the tooltip and the accessible name. */
function Count({
  n,
  tip,
  icon: Icon = ShapesIcon,
  tone,
}: {
  n: number | string
  tip: string
  icon?: typeof ShapesIcon
  tone?: "quiet" | "you"
}) {
  return (
    <span
      className={tone === "you" ? "lib-pc lib-pb you" : "lib-pc"}
      data-tone={tone}
      role="img"
      aria-label={tip}
      title={tip}
    >
      <Icon aria-hidden="true" className="size-3" />
      {n}
    </span>
  )
}

function GroupCounts({ group, query }: { group: LibraryGroup; query: string }) {
  if (query !== "")
    return (
      <Count
        n={`${group.rows.length} of ${group.total}`}
        tip={`${group.rows.length} of ${words(group.total)} match`}
      />
    )
  const conflictWord = group.conflicts === 1 ? "conflict" : "conflicts"
  return (
    <>
      <Count n={group.total} tip={words(group.total)} />
      {group.busy > 0 ? (
        <Count
          n={group.busy}
          tip={`${group.busy} being changed`}
          icon={GitBranchIcon}
          tone="quiet"
        />
      ) : null}
      {group.conflicts > 0 ? (
        <Count
          n={`${group.conflicts} ${conflictWord}`}
          tip={`${group.conflicts} page ${conflictWord}`}
          icon={GitBranchIcon}
          tone="you"
        />
      ) : null}
    </>
  )
}

function GroupName({
  group,
  folded,
  query,
  draggable,
  onToggle,
}: {
  group: LibraryGroup
  folded: boolean
  query: string
  draggable: boolean
  onToggle: () => void
}) {
  const { id, label, letters, color } = group.facts
  const bare = group.total === 0
  const Mark = bare ? LayersIcon : ChevronRightIcon
  const name = (
    <>
      <Mark aria-hidden="true" className="lib-chev size-[14px]" />
      <span className="pj-tilebox">
        <ProjectTile letters={letters} color={color} />
        {draggable ? <GripVerticalIcon className="pj-grip" aria-hidden="true" /> : null}
      </span>
      <span className="lib-pn">{label}</span>
      {bare ? (
        <span className="lib-pc">no artifacts yet</span>
      ) : (
        <GroupCounts group={group} query={query} />
      )}
      {group.hidden ? (
        <span className="lib-pc" title="You hid this project; the search found it">
          <EyeOffIcon aria-hidden="true" className="size-3" />
          Hidden
        </span>
      ) : null}
    </>
  )
  if (bare) return <span className="lib-pt off">{name}</span>
  return (
    <button
      type="button"
      className="lib-pt"
      aria-expanded={!folded}
      data-proj={id}
      onClick={onToggle}
    >
      {name}
    </button>
  )
}

export function LibraryGroupHead({
  group,
  folded,
  query,
  view,
  now,
  drag,
  onToggle,
  onNew,
  onMenu,
}: {
  group: LibraryGroup
  folded: boolean
  query: string
  view: LibraryView
  now: number
  drag: DragHandle
  onToggle: () => void
  onNew: () => void
  onMenu: ProjectMenuOpener | undefined
}) {
  const { id, label } = group.facts
  const active = view === "library"
  return (
    <h2
      className={cn("lib-ph", drag.draggable && "can-drag")}
      data-testid="library-project-head"
      onContextMenu={onMenu ? (event) => onMenu(id, event) : undefined}
      {...drag}
    >
      <GroupName
        group={group}
        folded={folded}
        query={query}
        draggable={drag.draggable === true}
        onToggle={onToggle}
      />
      {active && group.updated > 0 ? (
        <span className="lib-plast">changed {agoPhrase(group.updated, now)}</span>
      ) : null}
      {active ? (
        <button
          type="button"
          className="lib-plus"
          aria-label={`New artifact in ${label}`}
          title={`New artifact in ${label}`}
          onClick={onNew}
        >
          <PlusIcon aria-hidden="true" className="size-[14px]" />
        </button>
      ) : null}
      {onMenu ? (
        <button
          type="button"
          className="lib-plus"
          aria-label={`${label} options`}
          title={`${label} options`}
          aria-haspopup="menu"
          // Without a fold to focus, the project's keys and its focus live on this button.
          data-proj={group.total === 0 ? id : undefined}
          onClick={(event) => onMenu(id, event)}
        >
          <EllipsisIcon aria-hidden="true" className="size-[14px]" />
        </button>
      ) : null}
    </h2>
  )
}
