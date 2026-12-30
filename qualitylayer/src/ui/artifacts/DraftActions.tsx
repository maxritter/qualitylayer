// One set of draft actions for Library rows, task Files and the viewer. Keep dialogs outside the menu.
import { CopyIcon, EllipsisIcon, PencilIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { type Artifact, folderArtifactOf } from "../../core/artifact/format.ts"
import type { Api } from "../api.ts"
import { forgetArtifactVisits } from "../artifact/visit-store.ts"
import type { Route } from "../hooks.ts"
import { deleteFavorite, personalFavoriteKey } from "./favorites.ts"
import { DetailsDialog, LibraryProblem, libraryErrorMessage } from "./LibraryDialogs.tsx"
import { artifactSlug } from "./NewArtifactDialog.tsx"

type Props = {
  api: Api
  artifact: Artifact
  owner: string
  reload: () => void
  go?: (route: Route) => void
  onCopy?: (file: string) => void
  onDeleted?: () => void
  /** Renamed: told before the Library is read again, so a search can keep the row in view. */
  onRenamed?: () => void
}
type OpenDraft = Props & { expected: string; whole: string }

function draftWriter({ api, artifact, owner, expected, whole }: OpenDraft) {
  const where = { scope: artifact.scope, id: owner }
  const { file } = artifact
  const artifactMutate = api.artifactMutate?.bind(api)
  if (!artifactMutate) throw new Error("Open a local project to change its drafts.")
  return {
    rename: (title: string, purpose: string) =>
      artifactMutate(where, file, { action: "metadata", expected, title, purpose }),
    duplicate: async (title: string, purpose: string) => {
      const name = artifactSlug(title)
      if (name === "") throw new Error("Use a name with letters or digits.")
      const copy = await artifactMutate(
        where,
        file,
        folderArtifactOf(file)
          ? { action: "copyDraft", expected: whole, name }
          : { action: "copy", expected, name },
      )
      await artifactMutate(where, copy.file, {
        action: "metadata",
        expected: copy.revision,
        title,
        purpose,
      })
      return copy.file
    },
    remove: () => {
      const remove = () => artifactMutate(where, file, { action: "deleteDraft", expected: whole })
      return artifact.scope === "task"
        ? remove()
        : deleteFavorite(personalFavoriteKey(owner, file), artifact.title, remove)
    },
    restore: (id: string) => artifactMutate(where, file, { action: "restoreDraft", expected: id }),
  }
}

function DeleteDraft({ props, onClose }: { props: OpenDraft; onClose: () => void }) {
  const { artifact, reload } = props
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const draft = draftWriter(props)
  const submit = async () => {
    setBusy(true)
    setProblem(null)
    try {
      const removed = await draft.remove()
      const where = { scope: artifact.scope, id: props.owner }
      const folder = folderArtifactOf(artifact.file)
      forgetArtifactVisits(
        where,
        folder ? `${folder.root}/${folder.name}` : artifact.file,
        !!folder,
      )
      props.onDeleted?.()
      reload()
      toast.success(`Deleted “${artifact.title}”.`, {
        action: {
          label: "Undo",
          onClick: () =>
            void draft
              .restore(removed.revision)
              .then(reload)
              .catch((cause) => toast.error(libraryErrorMessage(cause))),
        },
      })
      onClose()
    } catch (cause) {
      setProblem(libraryErrorMessage(cause))
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(next) => (next || busy ? undefined : onClose())}>
      <DialogContent className="ds-new" data-testid="draft-delete">
        <DialogHeader>
          <DialogTitle>Delete “{artifact.title}”?</DialogTitle>
          <DialogDescription>
            {folderArtifactOf(artifact.file)
              ? "This moves the whole folder, including every page and asset, to Recently deleted."
              : "This moves the draft to Recently deleted."}{" "}
            Restore it from Artifacts › Archived.
          </DialogDescription>
        </DialogHeader>
        <LibraryProblem
          id="draft-delete-problem"
          problem={problem}
          reload={() => {
            onClose()
            reload()
          }}
        />
        <DialogFooter>
          <button type="button" className="q-btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="q-btn danger q-delete-confirm"
            disabled={busy}
            aria-busy={busy}
            aria-describedby="draft-delete-problem"
            onClick={() => void submit()}
          >
            {busy ? "Deleting…" : problem === null ? "Delete" : "Try deleting again"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DraftDetails({
  props,
  duplicate,
  onReload,
  onClose,
}: {
  props: OpenDraft
  duplicate: boolean
  onReload: () => void
  onClose: () => void
}) {
  const { artifact, owner, reload, go, onRenamed } = props
  const draft = draftWriter(props)
  const rename = async (title: string, purpose: string) => {
    await draft.rename(title, purpose)
    const where = { scope: artifact.scope, id: owner }
    const folder = folderArtifactOf(artifact.file)
    forgetArtifactVisits(where, folder ? `${folder.root}/${folder.name}` : artifact.file, !!folder)
    onRenamed?.()
    reload()
    toast.success(`Renamed to “${title}”`)
  }
  const copy = async (title: string, purpose: string) => {
    const file = await draft.duplicate(title, purpose)
    reload()
    toast.success(`Duplicated as “${title}”. The original is unchanged.`, {
      action: {
        label: "Open",
        onClick: () =>
          props.onCopy ? props.onCopy(file) : go?.({ view: "artifact", project: owner, file }),
      },
    })
  }
  return (
    <DetailsDialog
      heading={`${duplicate ? "Duplicate" : "Rename"} “${artifact.title}”`}
      note={
        duplicate
          ? artifact.scope === "task"
            ? "A separate draft in this task with its own history."
            : "A separate draft in this project with its own history."
          : "Links and history are preserved."
      }
      action={
        duplicate
          ? { label: "Duplicate", busy: "Working…" }
          : { label: "Rename", busy: "Renaming…" }
      }
      title={duplicate ? `${artifact.title} copy` : artifact.title}
      purpose={artifact.purpose}
      unchanged={duplicate}
      testId={duplicate ? "draft-duplicate" : "draft-rename"}
      save={duplicate ? copy : rename}
      reloadLabel="Discard edits and reload"
      reload={onReload}
      onClose={onClose}
    />
  )
}

type Action = "rename" | "duplicate" | "delete"
export function useDraftActions() {
  const [open, setOpen] = useState<{ action: Action; draft: OpenDraft } | null>(null)
  const close = () => setOpen(null)
  const begin = async (props: Props, action: Action) => {
    const { api, artifact, owner } = props
    try {
      if (!api.artifactSource) throw new Error("Open this draft on its computer.")
      const folder = !!folderArtifactOf(artifact.file) && action !== "rename"
      const { revision, meta, folderRevision } = await api.artifactSource(
        { scope: artifact.scope, id: owner },
        artifact.file,
        folder,
      )
      if (folder && !folderRevision)
        throw new Error("Read the entire folder again before continuing.")
      setOpen({
        action,
        draft: {
          ...props,
          expected: revision,
          whole: folderRevision ?? revision,
          artifact: {
            ...artifact,
            title: meta.title || artifact.title,
            purpose: meta.purpose ?? artifact.purpose,
          },
        },
      })
    } catch (cause) {
      toast.error(libraryErrorMessage(cause))
    }
  }
  const dialog =
    open?.action === "delete" ? (
      <DeleteDraft key={open.draft.whole} props={open.draft} onClose={close} />
    ) : open ? (
      <DraftDetails
        key={open.draft.expected}
        props={open.draft}
        duplicate={open.action === "duplicate"}
        onReload={() => void begin(open.draft, open.action)}
        onClose={close}
      />
    ) : null
  return { begin, dialog }
}

export function DraftMenuItems({ choose }: { choose: (action: Action) => void }) {
  return (
    <>
      <DropdownMenuItem onClick={() => choose("rename")}>
        <PencilIcon aria-hidden="true" />
        Rename…
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => choose("duplicate")}>
        <CopyIcon aria-hidden="true" />
        Duplicate…
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onClick={() => choose("delete")}>
        <Trash2Icon aria-hidden="true" />
        Delete…
      </DropdownMenuItem>
    </>
  )
}

export function DraftActions(props: Props) {
  const { begin, dialog } = useDraftActions()
  if (props.artifact.scope !== "project" || !props.api.artifactMutate || !props.api.artifactSource)
    return null
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className="lib-more"
              aria-label={`Actions for ${props.artifact.title}`}
              data-testid="library-row-actions"
            />
          }
        >
          <EllipsisIcon aria-hidden="true" className="size-[14px]" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DraftMenuItems choose={(action) => void begin(props, action)} />
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog}
    </>
  )
}
