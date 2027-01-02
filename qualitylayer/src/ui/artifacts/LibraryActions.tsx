// A Library artifact's management, the same on its row and in its viewer: Rename, Duplicate, Copy or
// show in another project, Archive or Restore, Delete. Each change goes through the guarded library
// route with the artifact's manager revision; a refusal (a stale revision, a taken name, an open draft)
// shows in the dialog and keeps what was typed. Archive and Delete are recoverable metadata: the
// artifact's folder and any source it points at stay where they are. Nothing moves between projects.

import {
  ArchiveIcon,
  CopyIcon,
  EllipsisIcon,
  EyeOffIcon,
  FolderInputIcon,
  PencilIcon,
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { type LastingArtifact, lastingDoc } from "../../core/artifact/format.ts"
import type { Api } from "../api.ts"
import type { Route } from "../hooks.ts"
import { CopyDialog } from "./LibraryCopyDialog.tsx"
import { DeleteDialog, libraryErrorMessage, RenameDialog } from "./LibraryDialogs.tsx"
import { useBoardMenu } from "./use-board-menu.tsx"

export type LibraryProject = { id: string; label: string }

type Props = {
  api: Api
  artifact: LastingArtifact
  /** The project the artifact lives in (its identity is `<owner>:<name>`). */
  owner: string
  projects: LibraryProject[]
  /** Read the overview again after a change, or to clear a stale revision. */
  reload: () => void
  go: (route: Route) => void
  /** Renamed: told before the Library is read again, so a search can keep the row in view. */
  onRenamed?: () => void
  onDeleteStart?: () => void
  onDeleteFailed?: () => void
  /** The project this row is only listed in (another project owns it): offers Stop showing there. */
  listedIn?: string
}

type Open = "rename" | "duplicate" | "copy" | "delete" | null

const labelOf = (projects: LibraryProject[], id: string) =>
  projects.find((p) => p.id === id)?.label ?? id

function LibraryMenuItems({
  deleted,
  archived,
  stale,
  busy,
  onOpen,
  onFlip,
}: {
  deleted: boolean
  archived: boolean
  stale: boolean
  busy: boolean
  onOpen: (next: Open) => void
  onFlip: (action: "archive" | "restore") => void
}) {
  if (deleted) {
    return (
      <DropdownMenuItem disabled={stale || busy} onClick={() => onFlip("restore")}>
        <RotateCcwIcon aria-hidden="true" />
        Restore to the Library
      </DropdownMenuItem>
    )
  }
  return (
    <>
      <DropdownMenuItem disabled={stale} onClick={() => onOpen("rename")}>
        <PencilIcon aria-hidden="true" />
        Rename…
      </DropdownMenuItem>
      <DropdownMenuItem disabled={stale} onClick={() => onOpen("duplicate")}>
        <CopyIcon aria-hidden="true" />
        Duplicate…
      </DropdownMenuItem>
      <DropdownMenuItem disabled={stale} onClick={() => onOpen("copy")}>
        <FolderInputIcon aria-hidden="true" />
        Copy or show in another project…
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      {archived ? (
        <DropdownMenuItem disabled={stale || busy} onClick={() => onFlip("restore")}>
          <RotateCcwIcon aria-hidden="true" />
          Restore to the Library
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem disabled={stale || busy} onClick={() => onFlip("archive")}>
          <ArchiveIcon aria-hidden="true" />
          Archive
        </DropdownMenuItem>
      )}
      <DropdownMenuItem variant="destructive" disabled={stale} onClick={() => onOpen("delete")}>
        <Trash2Icon aria-hidden="true" />
        Delete…
      </DropdownMenuItem>
    </>
  )
}

export function LibraryActiveDialog({
  open,
  api,
  artifact,
  owner,
  ownerLabel,
  projects,
  reload,
  go,
  onRenamed,
  onDeleteStart,
  onDeleteFailed,
  onFlipArchive,
  onClose,
}: {
  open: Open
  api: Api
  artifact: LastingArtifact
  owner: string
  ownerLabel: string
  projects: LibraryProject[]
  reload: () => void
  go: (route: Route) => void
  onRenamed?: () => void
  onDeleteStart?: () => void
  onDeleteFailed?: () => void
  onFlipArchive: () => void
  onClose: () => void
}) {
  if (open === "rename")
    return (
      <RenameDialog
        api={api}
        artifact={artifact}
        owner={owner}
        reload={reload}
        onRenamed={onRenamed}
        onClose={onClose}
      />
    )
  if (open === "duplicate" || open === "copy")
    return (
      <CopyDialog
        api={api}
        artifact={artifact}
        owner={owner}
        projects={projects}
        initialTarget={
          open === "duplicate" ? owner : (projects.find((p) => p.id !== owner)?.id ?? owner)
        }
        reload={reload}
        go={go}
        onClose={onClose}
      />
    )
  if (open === "delete")
    return (
      <DeleteDialog
        api={api}
        artifact={artifact}
        owner={owner}
        ownerLabel={ownerLabel}
        reload={reload}
        onDeleteStart={onDeleteStart}
        onDeleteFailed={onDeleteFailed}
        onArchive={() => {
          onClose()
          onFlipArchive()
        }}
        onClose={onClose}
      />
    )
  return null
}

export async function runFlipAction(params: {
  api: Api
  artifact: LastingArtifact
  owner: string
  ownerLabel: string
  action: "archive" | "restore"
  revision: string
  reload: () => void
  onUndo: (nextRevision: string) => void
}): Promise<void> {
  const { api, artifact, owner, ownerLabel, action, revision, reload, onUndo } = params
  const confirmInUse = action === "archive" && artifact.changing.length > 0
  const done = await api.manageLibraryArtifact(owner, artifact.name, {
    action,
    expected: revision,
    ...(confirmInUse ? { confirmInUse: true } : {}),
  })
  reload()
  const message =
    action === "archive"
      ? `Archived “${artifact.title}”. It's hidden from the Library; tasks that use it still open it.`
      : `Restored “${artifact.title}” to the ${ownerLabel} Library.`
  toast.success(message, {
    action: { label: "Undo", onClick: () => onUndo(done.revision) },
  })
}

function useLibraryMutations(props: {
  api: Api
  artifact: LastingArtifact
  owner: string
  ownerLabel: string
  projects: LibraryProject[]
  listedIn?: string
  reload: () => void
}) {
  const [busy, setBusy] = useState(false)
  const expected = props.artifact.managerRevision

  const flip = async (action: "archive" | "restore", revision = expected) => {
    if (revision === undefined || busy) return
    setBusy(true)
    try {
      await runFlipAction({
        api: props.api,
        artifact: props.artifact,
        owner: props.owner,
        ownerLabel: props.ownerLabel,
        action,
        revision,
        reload: props.reload,
        onUndo: (nextRevision) =>
          void flip(action === "archive" ? "restore" : "archive", nextRevision),
      })
    } catch (cause) {
      toast.error(libraryErrorMessage(cause))
      props.reload()
    } finally {
      setBusy(false)
    }
  }

  const stopShowing = async () => {
    if (props.listedIn === undefined || busy) return
    const targetProject = props.listedIn
    const ref = `${props.owner}:${props.artifact.name}`
    const where = labelOf(props.projects, targetProject)
    setBusy(true)
    try {
      await props.api.stopShowingArtifact(targetProject, ref)
      props.reload()
      toast.success(
        `“${props.artifact.title}” no longer shows in ${where}. It stays in ${props.ownerLabel}.`,
        {
          action: {
            label: "Undo",
            onClick: () =>
              void props.api
                .alsoShowArtifact(targetProject, ref)
                .then(props.reload)
                .catch((cause: unknown) => toast.error(libraryErrorMessage(cause))),
          },
        },
      )
    } catch (cause) {
      toast.error(libraryErrorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return { busy, flip, stopShowing }
}

/** What can be done with a Library artifact, as menu items, and the dialogs they open beside the menu. */
export function useLibraryMenu({
  api,
  artifact,
  owner,
  projects,
  reload,
  go,
  onRenamed,
  onDeleteStart,
  onDeleteFailed,
  listedIn,
}: Props) {
  const [open, setOpen] = useState<Open>(null)
  const ownerLabel = labelOf(projects, owner)
  const { busy, flip, stopShowing } = useLibraryMutations({
    ...{ api, artifact, owner, ownerLabel, projects, listedIn, reload },
  })
  const stale = artifact.managerRevision === undefined
  const items = (
    <>
      {listedIn !== undefined ? (
        <>
          <DropdownMenuItem disabled={busy} onClick={() => void stopShowing()}>
            <EyeOffIcon aria-hidden="true" />
            Stop showing in {labelOf(projects, listedIn)}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      ) : null}
      <LibraryMenuItems
        deleted={artifact.deletedAt !== undefined}
        archived={artifact.archivedAt !== undefined}
        stale={stale}
        busy={busy}
        onOpen={setOpen}
        onFlip={(action) => void flip(action)}
      />
      {stale ? (
        <p className="lib-menu-note">
          This App can't manage it yet: read the Library again, or update QualityLayer.
        </p>
      ) : null}
    </>
  )
  const dialog = (
    <LibraryActiveDialog
      {...{ open, api, artifact, owner, ownerLabel, projects, reload, go }}
      {...{ onRenamed, onDeleteStart, onDeleteFailed }}
      onFlipArchive={() => void flip("archive")}
      onClose={() => setOpen(null)}
    />
  )
  return { items, dialog }
}

/** The ⋯ menu of a row in the Library. */
export function LibraryActions(props: Props) {
  const { items, dialog } = useLibraryMenu(props)
  const { artifact, owner, go } = props
  const board = useBoardMenu({
    ...{ project: owner, title: artifact.title, go },
    target: { file: lastingDoc(artifact.name, artifact.entry) },
  })
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              ref={board.button}
              type="button"
              className="lib-more"
              aria-label={`Actions for ${props.artifact.title}`}
              data-testid="library-row-actions"
            />
          }
        >
          <EllipsisIcon aria-hidden="true" className="size-[14px]" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[250px]">
          {board.item}
          {items}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog}
      {board.links}
    </>
  )
}
