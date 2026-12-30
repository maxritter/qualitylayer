// Rename and Delete dialogs shared by LibraryActions.

import { useId, useState } from "react"
import { toast } from "sonner"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { LastingArtifact } from "../../core/artifact/format.ts"
import type { Api } from "../api.ts"
import { forgetLibraryVisits } from "../artifact/visit-store.ts"

export const libraryErrorMessage = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause)

/** What every dialog shares: a problem line that keeps the input, and a way to read the artifact again. */
export function LibraryProblem({
  id,
  problem,
  reloadLabel = "Read it again",
  reload,
}: {
  id: string
  problem: string | null
  reloadLabel?: string
  reload: () => void
}) {
  return (
    <p id={id} role="alert" className="ds-problem">
      {problem}
      {problem !== null ? (
        <>
          {" "}
          <button type="button" className="q-link" onClick={reload}>
            {reloadLabel}
          </button>
        </>
      ) : null}
    </p>
  )
}

/** A name and what the artifact shows, for Rename and a draft's Duplicate; a refusal keeps both. */
export function DetailsDialog({
  heading,
  note,
  action,
  title: savedTitle,
  purpose: savedPurpose,
  reloadLabel,
  unchanged = false,
  blocked = false,
  testId,
  save,
  reload,
  onClose,
}: {
  heading: string
  note: string
  action: { label: string; busy: string }
  title: string
  purpose: string
  /** Saving what is already there is allowed (a copy may keep the words). */
  unchanged?: boolean
  reloadLabel?: string
  blocked?: boolean
  testId: string
  save: (title: string, purpose: string) => Promise<void>
  reload: () => void
  onClose: () => void
}) {
  const [title, setTitle] = useState(savedTitle)
  const [purpose, setPurpose] = useState(savedPurpose)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const ids = { title: useId(), purpose: useId(), problem: useId() }
  const changed = title.trim() !== savedTitle || purpose.trim() !== savedPurpose
  const complete = title.trim() !== "" && (changed || unchanged)
  const ready = complete && !busy && !blocked
  const submit = async () => {
    if (!ready) return
    setBusy(true)
    setProblem(null)
    try {
      await save(title.trim(), purpose.trim())
      onClose()
    } catch (cause) {
      setProblem(libraryErrorMessage(cause))
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(next) => (next || busy ? undefined : onClose())}>
      <DialogContent className="ds-new" data-testid={testId}>
        <DialogHeader>
          <DialogTitle>{heading}</DialogTitle>
          <DialogDescription>{note}</DialogDescription>
        </DialogHeader>
        <form
          className="ds-new-form"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <label className="ds-field" htmlFor={ids.title}>
            Name
            <input
              id={ids.title}
              type="text"
              value={title}
              maxLength={120}
              autoComplete="off"
              aria-describedby={ids.problem}
              aria-invalid={problem !== null || title.trim() === ""}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label className="ds-field" htmlFor={ids.purpose}>
            What it shows
            <input
              id={ids.purpose}
              type="text"
              value={purpose}
              maxLength={600}
              autoComplete="off"
              onChange={(e) => setPurpose(e.target.value)}
            />
          </label>
          <LibraryProblem
            id={ids.problem}
            problem={problem}
            reload={reload}
            reloadLabel={reloadLabel}
          />
          <DialogFooter>
            <button type="button" className="q-btn" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="q-btn primary" disabled={!ready} aria-busy={busy}>
              {busy ? action.busy : problem !== null ? "Try again" : action.label}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function RenameDialog({
  api,
  artifact,
  owner,
  reload,
  onRenamed,
  onClose,
}: {
  api: Api
  artifact: LastingArtifact
  owner: string
  reload: () => void
  onRenamed?: () => void
  onClose: () => void
}) {
  const expected = artifact.managerRevision
  return (
    <DetailsDialog
      heading={`Rename “${artifact.title}”`}
      note="Links and history are preserved."
      action={{ label: "Rename", busy: "Renaming…" }}
      title={artifact.title}
      purpose={artifact.purpose}
      blocked={expected === undefined}
      testId="library-rename"
      reload={reload}
      onClose={onClose}
      save={async (title, purpose) => {
        if (expected === undefined) return
        await api.manageLibraryArtifact(owner, artifact.name, {
          action: "rename",
          expected,
          title,
          purpose,
        })
        forgetLibraryVisits(owner, artifact)
        onRenamed?.()
        reload()
        toast.success(`Renamed to “${title}”`)
      }}
    />
  )
}

export function DeleteDialog({
  api,
  artifact,
  owner,
  ownerLabel,
  reload,
  onArchive,
  onClose,
  onDeleteStart,
  onDeleteFailed,
}: {
  api: Api
  artifact: LastingArtifact
  owner: string
  ownerLabel: string
  reload: () => void
  onArchive: () => void
  onClose: () => void
  onDeleteStart?: () => void
  onDeleteFailed?: () => void
}) {
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const ids = { problem: useId() }
  const inUse = artifact.changing
  const ready = !busy && artifact.managerRevision !== undefined && (inUse.length === 0 || sure)
  const submit = async () => {
    if (!ready || artifact.managerRevision === undefined) return
    setBusy(true)
    setProblem(null)
    try {
      onDeleteStart?.()
      const done = await api.manageLibraryArtifact(owner, artifact.name, {
        action: "delete",
        expected: artifact.managerRevision,
        ...(inUse.length > 0 ? { confirmInUse: true } : {}),
      })
      forgetLibraryVisits(owner, artifact)
      reload()
      toast.success(`Deleted “${artifact.title}” from ${ownerLabel}.`, {
        action: {
          label: "Undo",
          onClick: () =>
            void api
              .manageLibraryArtifact(owner, artifact.name, {
                action: "restore",
                expected: done.revision,
              })
              .then(reload)
              .catch((cause) => toast.error(libraryErrorMessage(cause))),
        },
      })
      onClose()
    } catch (cause) {
      onDeleteFailed?.()
      setProblem(libraryErrorMessage(cause))
      setBusy(false)
    }
  }
  const tasks = [...new Set(inUse.map((c) => c.task.title))]
  return (
    <Dialog open onOpenChange={(next) => (next || busy ? undefined : onClose())}>
      <DialogContent className="ds-new" data-testid="library-delete">
        <DialogHeader>
          <DialogTitle>Delete “{artifact.title}”?</DialogTitle>
          <DialogDescription>
            It leaves the Library and every project that lists it. Its folder{" "}
            <code>{artifact.folder}</code>, its pages, comments and history are kept, so Restore
            brings it back as it was. No files are removed.
          </DialogDescription>
        </DialogHeader>
        {inUse.length > 0 ? (
          <div className="lib-inuse" role="note">
            <p>
              <b>{tasks.join(" and ")}</b> {tasks.length > 1 ? "draft" : "drafts"} on it. Each draft
              stays in its task; until you restore it, its base shows as deleted.
            </p>
            <label className="lib-check">
              <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
              Delete it anyway
            </label>
          </div>
        ) : null}
        <LibraryProblem id={ids.problem} problem={problem} reload={reload} />
        <DialogFooter>
          <button type="button" className="q-btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          {artifact.archivedAt === undefined ? (
            <button type="button" className="q-btn" disabled={busy} onClick={onArchive}>
              Archive instead
            </button>
          ) : null}
          <button
            type="button"
            className="q-btn danger q-delete-confirm"
            disabled={!ready}
            aria-busy={busy}
            aria-describedby={ids.problem}
            onClick={() => void submit()}
          >
            {busy ? "Deleting…" : problem !== null ? "Try deleting again" : "Delete"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
