// What the menus of a task's artifacts list: a draft's choices, a lasting artifact's, and the ones that
// manage a lasting artifact. Only the lists; what a choice does comes from the caller.

import {
  ArchiveIcon,
  ArrowUpRightIcon,
  ColumnsIcon,
  CopyIcon,
  ExternalLinkIcon,
  EyeIcon,
  FileIcon,
  PencilIcon,
  PinIcon,
  ShapesIcon,
  Trash2Icon,
} from "lucide-react"
import type { Artifact } from "../../core/artifact/format.ts"
import { trimEndCharacters } from "../../core/text-boundaries.ts"
import type { ArtifactWhere, LastingArtifact, TaskDetail } from "../api.ts"
import { copyText, type PointItem } from "../kit/PointMenu.tsx"
import { type DraftLine, draftedOn, type TaskLasting } from "./task-lasting.ts"

/** What a menu asks for that opens a dialog of its own. */
export type ManageAction = "rename" | "duplicate" | "delete"

export function buildDraftMenuItems(args: {
  draft: Artifact
  task: TaskDetail
  where: ArtifactWhere
  drafts: readonly Artifact[]
  lasting: TaskLasting
  readOnly: boolean
  line: DraftLine | null
  onOpen: (where: ArtifactWhere, artifact: Artifact) => void
  openInLibrary: (owner: string, artifact: LastingArtifact, page?: string) => void
  onKeep: (draft: Artifact) => void
  onAddPage: (draft: Artifact, artifact: LastingArtifact) => void
  onCompare: (draft: Artifact, artifact: LastingArtifact, owner: string) => void
  onRename: (draft: Artifact) => void
  onDuplicate: (draft: Artifact) => void
  onDelete: (draft: Artifact) => void
}): PointItem[] {
  const {
    draft,
    task,
    where,
    drafts,
    lasting,
    readOnly,
    line,
    onOpen,
    openInLibrary,
    onKeep,
    onAddPage,
    onCompare,
    onRename,
    onDuplicate,
    onDelete,
  } = args
  const on = draft.draftOn
  const found =
    line?.base !== undefined && line.owner !== null
      ? { artifact: line.base, owner: line.owner, deleted: line.state === "deleted" }
      : undefined
  const named = draftedOn([...drafts])
  const targets =
    on !== undefined
      ? []
      : lasting.artifacts.filter((each) => named.size === 0 || named.has(each.name))
  const items: PointItem[] = [
    { label: "Open", icon: <EyeIcon aria-hidden="true" />, onSelect: () => onOpen(where, draft) },
  ]
  if (found !== undefined) {
    items.push({
      label: found.deleted
        ? `Restore ${found.artifact.title}…`
        : `Open ${found.artifact.title} in the Library`,
      icon: <ShapesIcon aria-hidden="true" />,
      onSelect: () => openInLibrary(found.owner, found.artifact, on?.page),
    })
  }
  if (!readOnly) {
    items.push("separator", {
      label: "Save to library…",
      icon: <PinIcon aria-hidden="true" />,
      onSelect: () => onKeep(draft),
    })
    for (const target of targets) {
      items.push({
        label: `Add as a page of ${target.title}…`,
        icon: <FileIcon aria-hidden="true" />,
        onSelect: () => onAddPage(draft, target),
      })
    }
  }
  if (found !== undefined && !found.deleted) {
    items.push({
      label: `Compare with ${found.artifact.title}`,
      icon: <ColumnsIcon aria-hidden="true" />,
      onSelect: () => onCompare(draft, found.artifact, found.owner),
    })
  }
  items.push("separator")
  if (!readOnly) {
    items.push(
      {
        label: "Rename…",
        icon: <PencilIcon aria-hidden="true" />,
        onSelect: () => onRename(draft),
      },
      {
        label: "Duplicate…",
        icon: <CopyIcon aria-hidden="true" />,
        onSelect: () => onDuplicate(draft),
      },
    )
  }
  items.push({
    label: "Copy path",
    icon: <CopyIcon aria-hidden="true" />,
    onSelect: () => copyText(`${trimEndCharacters(task.dir, "\\/")}/${draft.file}`),
  })
  if (!readOnly) {
    items.push("separator", {
      label: "Delete…",
      icon: <Trash2Icon aria-hidden="true" />,
      danger: true,
      onSelect: () => onDelete(draft),
    })
  }
  return items
}

export function buildLastingMenuItems(args: {
  artifact: LastingArtifact
  owner: string
  readOnly: boolean
  openInLibrary: (owner: string, artifact: LastingArtifact) => void
  onDraftFrom: (artifact: LastingArtifact, owner: string) => void
}): PointItem[] {
  const { artifact, owner, readOnly, openInLibrary, onDraftFrom } = args
  const items: PointItem[] = [
    {
      label: "Open",
      icon: <EyeIcon aria-hidden="true" />,
      onSelect: () => openInLibrary(owner, artifact),
    },
  ]
  if (!readOnly && artifact.archivedAt === undefined && artifact.deletedAt === undefined) {
    items.push({
      label: "Draft on it in this task",
      icon: <ArrowUpRightIcon aria-hidden="true" />,
      onSelect: () => onDraftFrom(artifact, owner),
    })
  }
  if (artifact.claudeDesign !== undefined) {
    const link = artifact.claudeDesign
    items.push({
      label: "Open in Claude Design",
      icon: <ExternalLinkIcon aria-hidden="true" />,
      onSelect: () => void window.open(link, "_blank", "noopener,noreferrer"),
    })
  }
  return items
}

/** What a lasting artifact's menu adds where this App can manage it: Rename, Duplicate, Archive, Delete. */
export function manageMenuItems(args: {
  onManage: (open: ManageAction) => void
  onArchive: () => void
}): PointItem[] {
  const { onManage, onArchive } = args
  return [
    "separator",
    {
      label: "Rename…",
      icon: <PencilIcon aria-hidden="true" />,
      onSelect: () => onManage("rename"),
    },
    {
      label: "Duplicate…",
      icon: <CopyIcon aria-hidden="true" />,
      onSelect: () => onManage("duplicate"),
    },
    "separator",
    {
      label: "Archive",
      icon: <ArchiveIcon aria-hidden="true" />,
      onSelect: onArchive,
    },
    {
      label: "Delete…",
      icon: <Trash2Icon aria-hidden="true" />,
      danger: true,
      onSelect: () => onManage("delete"),
    },
  ]
}
