// The dialogs a choice in an artifact's menu asks for (Keep, Add as a page, Compare, Rename, and a
// lasting artifact's own), and which of them is open.

import { type ReactNode, useState } from "react"
import { toast } from "sonner"
import type { Artifact } from "../../core/artifact/format.ts"
import type {
  Api,
  ArtifactWhere,
  DraftedOn,
  KeepResult,
  LastingArtifact,
  TaskDetail,
} from "../api.ts"
import { LibraryActiveDialog, type LibraryProject } from "../artifacts/LibraryActions.tsx"
import { AddPageDialog } from "./AddPageDialog.tsx"
import { RenameArtifactDialog } from "./ArtifactDialogs.tsx"
import type { ManageAction } from "./artifact-menu-items.tsx"
import { CompareDialog, type CompareSides } from "./CompareArtifacts.tsx"
import { KeepDialog } from "./KeepDialog.tsx"
import type { DraftLine, TaskLasting } from "./task-lasting.ts"

/** A page of a lasting artifact as an artifact object, for `onOpen`, which only reads its file. */
export function lastingAsArtifact(artifact: LastingArtifact, page?: string): Artifact {
  const entry = artifact.pages.find((each) => each.page === page) ?? artifact.pages[0]
  return {
    file: entry?.file ?? `${artifact.folder}/${artifact.entry}`,
    name: artifact.name,
    scope: "project",
    title: artifact.title,
    purpose: artifact.purpose,
    changed: null,
    updated: artifact.updated,
    sections: [],
    width: null,
    thumb: null,
    comments: 0,
  }
}

export function compareSidesOf(args: {
  api: Api
  task: TaskDetail
  draft: Artifact
  artifact: LastingArtifact
  owner: string
}): CompareSides {
  const { api, task, draft, artifact, owner } = args
  const on = draft.draftOn
  const pages =
    draft.pages !== undefined
      ? draft.pages
          .filter((each) => on?.page === undefined || each.page === on.page)
          .map(({ page, title, file }) => ({ page, title, file }))
      : [{ page: on?.page ?? `${draft.name}.html`, title: draft.title, file: draft.file }]
  return {
    api,
    task,
    project: owner,
    artifact: {
      name: artifact.name,
      title: artifact.title,
      pages: artifact.pages.map(({ page, title, file }) => ({ page, title, file })),
    },
    draft: { name: draft.name, title: draft.title, pages },
    ...(on?.page !== undefined ? { page: on.page } : {}),
  }
}

export function notifyKept(result: KeepResult, notShown: string[], projectName: string) {
  toast.success(
    result.where === "repository"
      ? `Saved to the ${projectName} Library as ${result.path}. Every task of ${projectName} can draft on it.`
      : `Saved only on this computer in ${result.path}.`,
  )
  if (notShown.length > 0)
    toast.error(`It could not be listed under ${notShown.join(", ")}. Try again from that project.`)
}

type Managed = { artifact: LastingArtifact; owner: string; open: ManageAction }

/** Which dialog is open and for what; one state each, so closing one leaves the others alone. */
export function useMenuDialogs() {
  const [keeping, setKeeping] = useState<Artifact | null>(null)
  const [adding, setAdding] = useState<{ draft: Artifact; artifact: LastingArtifact } | null>(null)
  const [comparing, setComparing] = useState<CompareSides | null>(null)
  const [renaming, setRenaming] = useState<Artifact | null>(null)
  const [managing, setManaging] = useState<Managed | null>(null)
  return {
    keeping,
    setKeeping,
    adding,
    setAdding,
    comparing,
    setComparing,
    renaming,
    setRenaming,
    managing,
    setManaging,
  }
}

type DialogsProps = {
  api: Api
  task: TaskDetail
  where: ArtifactWhere
  lasting: TaskLasting
  /** The file in view: a rename of it opens it under its new name. */
  current: string | null
  dialogs: ReturnType<typeof useMenuDialogs>
  projects: LibraryProject[]
  /** What the draft being kept says about its base. */
  baseOf: (draft: Artifact) => DraftLine | null
  ownerLabel: (owner: string) => string
  onOpen: (where: ArtifactWhere, artifact: Artifact) => void
  /** The task's own list is read again. */
  reload: () => void
  /** The task's list and the Library are read again. */
  refresh: () => void
  onArchive: (artifact: LastingArtifact, owner: string) => void
  children?: ReactNode
}

function ManagedDialog({
  managing,
  ...props
}: Omit<DialogsProps, "children"> & { managing: Managed }) {
  const { api, dialogs, projects, ownerLabel, onOpen, refresh, onArchive } = props
  return (
    <LibraryActiveDialog
      {...managing}
      api={api}
      ownerLabel={ownerLabel(managing.owner)}
      projects={projects}
      reload={refresh}
      go={(route) => {
        if (route.view === "artifact")
          onOpen(
            { scope: "project", id: route.project },
            { ...lastingAsArtifact(managing.artifact), file: route.file },
          )
      }}
      onClose={() => dialogs.setManaging(null)}
      onFlipArchive={() => onArchive(managing.artifact, managing.owner)}
    />
  )
}

export function ArtifactMenuDialogs({ children, ...props }: DialogsProps) {
  const { api, task, where, lasting, current, dialogs, baseOf, onOpen, reload, refresh } = props
  const { keeping, adding, comparing, renaming, managing } = dialogs
  const renamed = (next: string) => {
    toast.success("Renamed")
    if (renaming !== null && current === renaming.file)
      onOpen(where, {
        ...renaming,
        file: next,
        name: next.replace(/^.*\//, "").replace(/\.html$/, ""),
      })
    reload()
  }
  return (
    <>
      <KeepDialog
        api={api}
        task={task}
        draft={keeping}
        base={keeping !== null ? baseOf(keeping) : null}
        projects={lasting.query.data?.projects ?? []}
        onClose={() => dialogs.setKeeping(null)}
        onKept={(result, notShown, projectName) => {
          notifyKept(result, notShown, projectName)
          refresh()
        }}
      />
      <AddPageDialog
        api={api}
        task={task}
        draft={adding?.draft ?? null}
        artifact={adding?.artifact ?? null}
        onClose={() => dialogs.setAdding(null)}
        onAdded={(_: DraftedOn, artifact: LastingArtifact) => {
          toast.success(`Added. It folds into ${artifact.title} at Verify.`)
          refresh()
        }}
      />
      <CompareDialog sides={comparing} onClose={() => dialogs.setComparing(null)} />
      <RenameArtifactDialog
        api={api}
        where={where}
        draft={renaming}
        onClose={() => dialogs.setRenaming(null)}
        onDone={renamed}
      />
      {children}
      {managing && <ManagedDialog {...props} managing={managing} />}
    </>
  )
}
