import { ArrowLeftIcon, LayersIcon, PinIcon, ShapesIcon } from "lucide-react"
import type { ReactNode } from "react"
import { createPortal } from "react-dom"
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"
import type { Artifact } from "../../core/artifact/format.ts"
import type { TaskCost } from "../../core/cost/labels.ts"
import type { Api, ArtifactWhere, LastingArtifact, TaskDetail } from "../api.ts"
import { thumbSrc } from "../artifacts/thumb-src.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import { fileOf } from "../model.ts"
import { TaskListToggle } from "../shell/TaskListToggle.tsx"
import { TaskTopBar } from "../shell/TaskTopBar.tsx"
import { SidebarButton } from "../sidebar/HeaderButtons.tsx"
import { type DraftLine, draftLine, type TaskLasting } from "./task-lasting.ts"

export function galleryThumbnails(artifacts: readonly Artifact[], where: ArtifactWhere) {
  const pictures = new Map<string, string>()
  for (const saved of artifacts) {
    for (const page of saved.pages ?? [saved]) {
      if (page.thumb) pictures.set(page.file, thumbSrc(where, page.file, page.thumb))
    }
  }
  return pictures
}

export function defaultArtifactTitle(artifact: Artifact | null, file: string): string {
  return (
    artifact?.title ??
    file
      .replace(/^.*\//, "")
      .replace(/\.html$/, "")
      .replaceAll("-", " ")
  )
}

export function resolveDraftBase(
  artifact: Artifact | null,
  lasting: TaskLasting,
  task: TaskDetail,
) {
  const line =
    artifact !== null
      ? draftLine(
          artifact,
          lasting.artifacts,
          task.id,
          lasting.query.data !== null
            ? { projects: lasting.query.data.projects, project: task.project }
            : undefined,
        )
      : null
  const base =
    line?.base !== undefined && line.owner !== null
      ? { artifact: line.base, owner: line.owner }
      : null
  return { line, base }
}

export function openArtifactInBrowser(
  api: Api,
  where: ArtifactWhere,
  selectedFile: string,
  location: { file?: string; section?: string },
  onError: (message: string) => void,
) {
  void api
    .artifactOpen(where, location.file ?? selectedFile, "browser", {
      viewer: true,
      section: location.section,
    })
    .catch((cause: Error) => onError(cause.message))
}

function draftBaseText(line: DraftLine, sameName: boolean, deletedBase: boolean): string {
  const pagesOfBase = line.pages.join(", ")
  if (deletedBase) return sameName ? "the Library copy was deleted" : `${line.title} was deleted`
  const target = sameName
    ? `on ${pagesOfBase !== "" ? pagesOfBase : "the Library copy"}`
    : `on ${line.title}${pagesOfBase !== "" ? ` › ${pagesOfBase}` : ""}`
  return `${target}${line.state === "archived" ? " (archived)" : ""}`
}

export function DraftRelationBadge({
  line,
  title,
  base,
  onOpenBase,
}: {
  line: DraftLine | null
  title: string
  base: { artifact: LastingArtifact; owner: string } | null
  onOpenBase: () => void
}) {
  if (line === null) return null
  const deletedBase = line.state === "deleted"
  const pagesOfBase = line.pages.join(", ")
  const sameName = line.title.trim().toLowerCase() === title.trim().toLowerCase()
  const buttonTitle = deletedBase
    ? `${line.title} was deleted from the Library. Open it to restore it`
    : `Draft on ${line.title}${pagesOfBase !== "" ? ` › ${pagesOfBase}` : ""}. Open it in the Library`
  return (
    <span className="dg-rel" data-testid="draft-base">
      <span
        className="dg-kind"
        title="A working artifact of this task. It stays in this task's Files until you save it to the Library or Review folds it in."
      >
        Draft
      </span>
      {base !== null ? (
        <button type="button" className="dg-on" title={buttonTitle} onClick={onOpenBase}>
          <LayersIcon size={13} aria-hidden="true" />
          <span className="truncate">{draftBaseText(line, sameName, deletedBase)}</span>
        </button>
      ) : (
        <span className="dg-on off">
          {sameName ? "not in the Library" : `${line.title} is not in the Library`}
        </span>
      )}
    </span>
  )
}

export function TaskArtifactMoreItems({
  artifact,
  base,
  deletedBase,
  readOnly,
  onOpenBase,
  onKeep,
}: {
  artifact: Artifact | null
  base: { artifact: LastingArtifact; owner: string } | null
  deletedBase: boolean
  readOnly: boolean
  onOpenBase: () => void
  onKeep: (artifact: Artifact) => void
}) {
  if (artifact === null || (base === null && readOnly)) return undefined
  return (
    <>
      {base !== null ? (
        <DropdownMenuItem onClick={onOpenBase}>
          <ShapesIcon aria-hidden="true" />
          {deletedBase
            ? `Restore ${base.artifact.title}…`
            : `Open ${base.artifact.title} in the Library`}
        </DropdownMenuItem>
      ) : null}
      {!readOnly ? (
        <DropdownMenuItem onClick={() => onKeep(artifact)}>
          <PinIcon aria-hidden="true" />
          Save to library…
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuSeparator />
    </>
  )
}

export function TaskArtifactTopBar({
  surface,
  task,
  planWorkspace,
  cost,
  compact,
  menu,
  agentStatus,
  rail,
  topBar,
  back,
  setBar,
}: {
  /** Leaves the artifact for the step it was opened from. */
  back: { label: string; onClick: () => void }
  /** The place in this header where the artifact's own tools stand, so one row holds both. */
  setBar: (node: HTMLElement | null) => void
  surface: TaskSurfaceProps
  task: TaskDetail
  planWorkspace: boolean
  cost?: TaskCost | null
  compact: boolean
  menu: { compact: boolean; onOpen: () => void } | null
  agentStatus: ReactNode
  rail: { open: boolean; onToggle: () => void; what?: string }
  topBar?: HTMLElement | null
}) {
  const shell = planWorkspace ? { ...surface, view: fileOf(task, "plan") } : surface
  return (
    <TaskTopBar {...shell} cost={cost} actions={compact} factory={false} track={false}>
      <div className="q-head" data-testid="task-head" hidden={compact}>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {menu ? (
            <TaskListToggle
              look="plain"
              className="q-btn sm quiet order-first shrink-0"
              iconSize={16}
              onOpen={menu.onOpen}
            />
          ) : null}
          <button
            type="button"
            className="q-btn sm quiet icon order-first shrink-0"
            aria-label={`Back to ${back.label}`}
            title={`Back to ${back.label}`}
            onClick={back.onClick}
          >
            <ArrowLeftIcon size={16} aria-hidden="true" />
          </button>
          <h1 className="q-title" title={task.title}>
            <span className="truncate">{task.title}</span>
          </h1>
        </div>
        {compact ? null : <div ref={setBar} className="ir-artifact-bar" />}
        <div className="q-tools">
          {compact ? null : (
            <>
              {agentStatus}
              <SidebarButton shown={rail.open} onOpen={rail.onToggle} />
            </>
          )}
        </div>
      </div>
      {compact && topBar
        ? createPortal(
            <span className="ir-pinned-status flex flex-none items-center gap-2">
              {surface.boardLinks}
              {agentStatus}
              <SidebarButton shown={rail.open} onOpen={rail.onToggle} />
            </span>,
            topBar,
          )
        : null}
    </TaskTopBar>
  )
}
