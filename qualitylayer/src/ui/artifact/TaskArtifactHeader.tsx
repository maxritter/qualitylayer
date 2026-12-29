import { LayersIcon, PinIcon, ShapesIcon } from "lucide-react"
import type { ReactNode } from "react"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import type { Artifact } from "../../core/artifact/format.ts"
import type { TaskCost } from "../../core/cost/labels.ts"
import type { Api, ArtifactWhere, LastingArtifact, TaskDetail } from "../api.ts"
import { thumbSrc } from "../artifacts/thumb-src.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import { fileOf } from "../model.ts"
import type { Fact } from "../shell/bar-facts.ts"
import { useBarEditing } from "../shell/bar-slots.tsx"
import { TaskTopBar } from "../shell/TaskTopBar.tsx"
import type { ArtifactBarParts } from "./ArtifactPageBar.tsx"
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

const DRAFT_TITLE =
  "A working artifact of this task. It stays in this task's Files until you save it to the Library or Review folds it in."

function draftBaseText(line: DraftLine, sameName: boolean, deletedBase: boolean): string {
  const pagesOfBase = line.pages.join(", ")
  if (deletedBase) return sameName ? "the Library copy was deleted" : `${line.title} was deleted`
  const target = sameName
    ? `on ${pagesOfBase !== "" ? pagesOfBase : "the Library copy"}`
    : `on ${line.title}${pagesOfBase !== "" ? ` › ${pagesOfBase}` : ""}`
  return `${target}${line.state === "archived" ? " (archived)" : ""}`
}

/** "Draft on Checkout": what the draft builds on, and the way there. */
export function draftFact(
  line: DraftLine | null,
  title: string,
  base: { artifact: LastingArtifact; owner: string } | null,
  onOpenBase: () => void,
): Fact[] {
  if (line === null) return []
  const sameName = line.title.trim().toLowerCase() === title.trim().toLowerCase()
  if (base === null) {
    const words = sameName
      ? "Draft, not in the Library"
      : `Draft, ${line.title} is not in the Library`
    return [{ key: "draft", words, title: DRAFT_TITLE }]
  }
  const deleted = line.state === "deleted"
  const pages = line.pages.join(", ")
  return [
    {
      key: "draft",
      icon: LayersIcon,
      words: `Draft ${draftBaseText(line, sameName, deleted)}`,
      title: deleted
        ? `${line.title} was deleted from the Library. Open it to restore it`
        : `Draft on ${line.title}${pages === "" ? "" : ` › ${pages}`}. Open it in the Library`,
      open: onOpenBase,
    },
  ]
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
    </>
  )
}

type TaskArtifactTopBarProps = {
  /** Leaves the artifact for the step it was opened from. */
  back: { label: string; onClick: () => void }
  title: string
  parts: ArtifactBarParts | null
  /** The artifact's own rows of the ⋯ menu: its place in the Library, its name, Delete. */
  ownItems: ReactNode
  surface: TaskSurfaceProps
  task: TaskDetail
  planWorkspace: boolean
  cost?: TaskCost | null
  menu: { compact: boolean; onOpen: () => void } | null
  panel: { open: boolean; onToggle: () => void }
}

/** The task's own two rows, with the artifact's parts in them; without a page they only lead back. */
export function TaskArtifactTopBar({
  surface,
  task,
  planWorkspace,
  cost,
  menu,
  panel,
  back,
  title,
  parts,
  ownItems,
}: TaskArtifactTopBarProps) {
  useBarEditing(parts?.hint ?? null)
  const shell = planWorkspace ? { ...surface, view: fileOf(task, "plan") } : surface
  return (
    <TaskTopBar
      {...shell}
      cost={cost}
      onTaskList={menu?.onOpen}
      panel={panel}
      within={{
        name: title,
        back,
        picker: (
          <>
            {parts?.picker}
            {parts?.views}
          </>
        ),
      }}
      facts={parts?.facts}
      tools={parts?.tools}
      place={parts?.look}
      pageMenu={
        parts ? (
          <>
            {parts.menu}
            {ownItems}
          </>
        ) : null
      }
    />
  )
}
