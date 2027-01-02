// The menus of the artifacts in a task's Files tab, defined once: a draft's (the "…" button and a
// right-click) and a lasting artifact's. Each opens at the pointer through the App's point menu and owns
// the dialogs its choices ask for (Keep, Add as a page, Rename, Delete).

import type { ReactNode } from "react"
import { toast } from "sonner"
import type { Artifact } from "../../core/artifact/format.ts"
import type { Api, ArtifactWhere, LastingArtifact, TaskDetail } from "../api.ts"
import { DraftMenuItems, useDraftActions } from "../artifacts/DraftActions.tsx"
import { runFlipAction } from "../artifacts/LibraryActions.tsx"
import { noteOrigin } from "../artifacts/origin.ts"
import { usePointMenu } from "../kit/PointMenu.tsx"
import { ArtifactMenuDialogs, lastingAsArtifact, useMenuDialogs } from "./ArtifactMenuDialogs.tsx"
import {
  buildDraftMenuItems,
  buildLastingMenuItems,
  type ManageAction,
  manageMenuItems,
} from "./artifact-menu-items.tsx"
import { draftLine, type TaskLasting } from "./task-lasting.ts"
import { compareOnOpen } from "./use-versions.ts"
import "./task-lasting.css"

type Pointer = Parameters<ReturnType<typeof usePointMenu>["open"]>[0]

type MenusInput = {
  api: Api | undefined
  task: TaskDetail | undefined
  where: ArtifactWhere
  drafts: Artifact[]
  lasting: TaskLasting
  readOnly: boolean
  current: string | null
  onOpen: (where: ArtifactWhere, artifact: Artifact) => void
  /** The artifact on the screen is being renamed: it is not gone. */
  onRenaming?: ((pending: boolean) => void) | undefined
  reload: () => void
}

/** The same with the two a menu cannot do without: the API it writes through and its task. */
type MenusContext = MenusInput & { api: Api; task: TaskDetail; refresh: () => void }

type ArtifactMenus = {
  enabled: boolean
  viewerItems?: ReactNode
  draftMenu: (event: Pointer, draft: Artifact) => void
  lastingMenu: (event: Pointer, artifact: LastingArtifact, owner?: string) => void
  openInLibrary: (owner: string, artifact: LastingArtifact, page?: string) => void
  keep: (draft: Artifact) => void
  node: ReactNode
}

/** Without an API or a task nothing can be changed: a lasting artifact still opens. */
const readerMenus = (onOpen: MenusInput["onOpen"]): ArtifactMenus => ({
  enabled: false,
  draftMenu: () => undefined,
  lastingMenu: () => undefined,
  openInLibrary: (owner, artifact, page) =>
    onOpen({ scope: "project", id: owner }, lastingAsArtifact(artifact, page)),
  keep: () => undefined,
  node: null,
})

function baseLineOf({ lasting, task }: MenusContext, draft: Artifact) {
  const overview = lasting.query.data
  return draftLine(
    draft,
    lasting.artifacts,
    task.id,
    overview !== null ? { projects: overview.projects, project: task.project } : undefined,
  )
}

/** Drafts on a lasting artifact in this task and opens the draft. */
async function draftFrom(context: MenusContext, artifact: LastingArtifact, owner: string) {
  const { api, task, where, onOpen, refresh } = context
  try {
    const made = await api.draftOnArtifact(task.id, {
      artifact: artifact.name,
      ...(owner !== task.project ? { project: owner } : {}),
    })
    toast.success(`Drafting on ${artifact.title}: ${made.file}`)
    refresh()
    onOpen(where, {
      ...lastingAsArtifact(artifact),
      file: made.file,
      name: made.draft,
      scope: "task",
      draftOn: made.draftOn,
    })
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : String(cause))
  }
}

type Flip = {
  artifact: LastingArtifact
  owner: string
  ownerLabel: string
  action: "archive" | "restore"
  revision: string | undefined
}

/** Archives or restores a lasting artifact; Undo turns it back at the revision that left. */
function flipArtifact(context: MenusContext, flip: Flip) {
  const { api, refresh } = context
  const { action, revision } = flip
  if (!revision) return
  const back = action === "archive" ? "restore" : "archive"
  void runFlipAction({
    ...flip,
    api,
    revision,
    reload: refresh,
    onUndo: (next) => flipArtifact(context, { ...flip, action: back, revision: next }),
  }).catch((cause: Error) => {
    toast.error(cause.message)
    refresh()
  })
}

export function useArtifactMenus(input: MenusInput): ArtifactMenus {
  const { api, task, where, drafts, lasting, readOnly, current, onOpen, reload } = input
  const { open, menu } = usePointMenu()
  const dialogs = useMenuDialogs()
  const actions = useDraftActions()
  if (api === undefined || task === undefined) return readerMenus(onOpen)

  const refresh = () => {
    reload()
    lasting.reload()
  }
  const context: MenusContext = { ...input, api, task, refresh }
  const openInLibrary = (owner: string, artifact: LastingArtifact, page?: string) => {
    noteOrigin(task.title, owner, artifact.name)
    onOpen({ scope: "project", id: owner }, lastingAsArtifact(artifact, page))
  }
  const choose = (draft: Artifact, action: ManageAction) => {
    if (action === "rename" && !draft.pages) return dialogs.setRenaming(draft)
    void actions.begin(
      {
        api,
        artifact: draft,
        owner: where.id,
        reload: refresh,
        onCopy: (file) => onOpen(where, { ...draft, file }),
      },
      action,
    )
  }
  const draftMenu = (event: Pointer, draft: Artifact) =>
    open(
      event,
      buildDraftMenuItems({
        draft,
        task,
        where,
        drafts,
        lasting,
        readOnly,
        line: baseLineOf(context, draft),
        onOpen,
        openInLibrary,
        onKeep: dialogs.setKeeping,
        onAddPage: (d, artifact) => dialogs.setAdding({ draft: d, artifact }),
        onCompare: (d) => {
          compareOnOpen(d.file)
          onOpen(where, d)
        },
        onRename: (d) => choose(d, "rename"),
        onDuplicate: (d) => choose(d, "duplicate"),
        onDelete: (d) => choose(d, "delete"),
      }),
    )
  const projects = lasting.query.data?.projects.map((p) => ({ id: p.id, label: p.name })) ?? []
  const ownerLabel = (owner: string) => projects.find((p) => p.id === owner)?.label ?? owner
  const archive = (artifact: LastingArtifact, owner: string) =>
    flipArtifact(context, {
      artifact,
      owner,
      ownerLabel: ownerLabel(owner),
      action: "archive",
      revision: artifact.managerRevision,
    })
  const lastingMenu = (event: Pointer, artifact: LastingArtifact, owner = task.project) => {
    const manageable = !readOnly && Boolean(artifact.managerRevision)
    const manage = manageable
      ? manageMenuItems({
          onManage: (what) => dialogs.setManaging({ artifact, owner, open: what }),
          onArchive: () => archive(artifact, owner),
        })
      : []
    const items = buildLastingMenuItems({
      artifact,
      owner,
      readOnly,
      openInLibrary,
      onDraftFrom: (a, o) => void draftFrom(context, a, o),
    })
    open(event, [...items, ...manage])
  }
  const shown = drafts.find(
    (d) => d.file === current || d.pages?.some((page) => page.file === current),
  )

  return {
    enabled: true,
    viewerItems:
      shown && !readOnly ? <DraftMenuItems choose={(action) => choose(shown, action)} /> : null,
    draftMenu,
    lastingMenu,
    openInLibrary,
    keep: dialogs.setKeeping,
    node: (
      <>
        {menu}
        <ArtifactMenuDialogs
          api={api}
          task={task}
          where={where}
          lasting={lasting}
          current={current}
          dialogs={dialogs}
          projects={projects}
          baseOf={(draft) => baseLineOf(context, draft)}
          ownerLabel={ownerLabel}
          onOpen={onOpen}
          onRenaming={input.onRenaming}
          reload={reload}
          refresh={refresh}
          onArchive={archive}
        >
          {actions.dialog}
        </ArtifactMenuDialogs>
      </>
    ),
  }
}
