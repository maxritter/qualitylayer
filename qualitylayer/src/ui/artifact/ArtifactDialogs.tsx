import { useId, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { Artifact } from "../../core/artifact/format.ts"
import type { Api, ArtifactWhere } from "../api.ts"

const SLUG = /^[a-z0-9][a-z0-9-]*$/

export function RenameArtifactDialog({
  api,
  where,
  draft,
  onClose,
  onDone,
  onRenaming,
}: {
  api: Api
  where: ArtifactWhere
  draft: Artifact | null
  onClose: () => void
  onDone: (file: string) => void
  /** The old path can leave the live list before the new one is known. */
  onRenaming?: ((pending: boolean) => void) | undefined
}) {
  return (
    <Dialog open={draft !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      {draft !== null ? (
        <RenameForm
          key={draft.file}
          api={api}
          where={where}
          draft={draft}
          onClose={onClose}
          onDone={onDone}
          onRenaming={onRenaming}
        />
      ) : null}
    </Dialog>
  )
}

function RenameForm({
  api,
  where,
  draft,
  onClose,
  onDone,
  onRenaming,
}: {
  api: Api
  where: ArtifactWhere
  draft: Artifact
  onClose: () => void
  onDone: (file: string) => void
  onRenaming?: ((pending: boolean) => void) | undefined
}) {
  const [name, setName] = useState(draft.name)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const id = useId()
  const valid = SLUG.test(name) && name.length <= 100
  const save = async () => {
    if (busy || !valid) return
    if (name === draft.name) return onClose()
    setBusy(true)
    setProblem(null)
    try {
      if (api.artifactSource === undefined || api.artifactMutate === undefined)
        throw new Error("This App cannot rename artifacts.")
      const source = await api.artifactSource(where, draft.file)
      onRenaming?.(true)
      const changed = await api.artifactMutate(where, draft.file, {
        action: "rename",
        name,
        expected: source.revision,
      })
      onDone(changed.file)
      onClose()
    } catch (cause) {
      onRenaming?.(false)
      setProblem(cause instanceof Error ? cause.message : "The artifact could not be renamed.")
      setBusy(false)
    }
  }
  return (
    <DialogContent className="kd sm:max-w-[420px]" data-testid="rename-artifact">
      <DialogHeader>
        <DialogTitle>Rename this artifact</DialogTitle>
        <DialogDescription>
          Lower-case letters, digits and dashes. Its feedback names the file, so an artifact with
          feedback keeps its name.
        </DialogDescription>
      </DialogHeader>
      <form
        className="kd-form"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <label className="kd-field" htmlFor={id}>
          Name
          <input
            id={id}
            className="kd-input"
            value={name}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {problem !== null ? (
          <p className="kd-bad" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="kd-actions">
          <button type="button" className="q-btn quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="q-btn primary" disabled={busy || !valid}>
            Rename
          </button>
        </div>
      </form>
    </DialogContent>
  )
}
