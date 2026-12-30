// The saved artifact its details panel works on: read with its versions, and changed one step at a time.

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { folderArtifactOf } from "../../core/artifact/format.ts"
import type {
  ArtifactHistory,
  ArtifactMutation,
  ArtifactSource,
} from "../../core/artifact/workspace.ts"
import type { Api, ArtifactWhere } from "../api.ts"
import type { ArtifactManager } from "./ArtifactManage.tsx"
import { forgetArtifactVisits } from "./visit-store.ts"

async function fetchProvenance(
  api: Api,
  where: ArtifactWhere,
  file: string,
): Promise<ArtifactHistory> {
  if (api.artifactProvenance) return api.artifactProvenance(where, file)
  return { revisions: (await api.artifactHistory?.(where, file)) ?? [] }
}

/** Deletes nothing for good: the page that was just removed is one click away. */
function offerRestore({ api, where, file, onChanged }: ArtifactManager, revision: string) {
  const restore = async () => {
    const history = await api.artifactHistory?.(where, file)
    const saved = history?.find((entry) => entry.revision === revision)
    if (!saved || !api.artifactMutate) throw new Error("The deleted page is no longer in history.")
    await api.artifactMutate(where, file, { action: "restore", expected: "0", id: saved.id })
    onChanged(file)
  }
  toast.success(`Deleted ${file.split("/").at(-1)}.`, {
    action: {
      label: "Undo",
      onClick: () =>
        restore().catch((cause: unknown) =>
          toast.error(cause instanceof Error ? cause.message : "Could not restore the page."),
        ),
    },
  })
}

async function writeChange(
  manager: ArtifactManager,
  mutation: ArtifactMutation,
  mutate: NonNullable<Api["artifactMutate"]>,
) {
  const { where, file } = manager
  const rename = mutation.action === "rename"
  if (rename) manager.onRenaming?.(true)
  const changed = await mutate(where, file, mutation).catch((cause: unknown) => {
    if (rename) manager.onRenaming?.(false)
    throw cause
  })
  if (rename && changed.file === file) manager.onRenaming?.(false)
  return changed
}

async function applyArtifactMutation(args: {
  manager: ArtifactManager
  mutation: ArtifactMutation
  onClose: () => void
  applySource: (read: ArtifactSource) => void
  setProvenance: (next: ArtifactHistory | null) => void
  setNotice: (next: string) => void
}) {
  const { manager, mutation, onClose, applySource, setProvenance, setNotice } = args
  const { api, where, file, onChanged } = manager
  if (!api.artifactMutate) return
  const changed = await writeChange(manager, mutation, api.artifactMutate)
  if (changed.deleted || changed.file !== file) {
    const folder = mutation.action === "deleteDraft" ? folderArtifactOf(file) : null
    if (folder) forgetArtifactVisits(where, `${folder.root}/${folder.name}`, true)
    else forgetArtifactVisits(where, file)
  }
  onChanged(changed.file, changed.deleted)
  if (changed.deleted && folderArtifactOf(file)) offerRestore(manager, mutation.expected)
  if (changed.deleted || changed.file !== file) {
    onClose()
    return
  }
  const read = await api.artifactSource?.(where, file)
  if (read) applySource(read)
  setProvenance(await fetchProvenance(api, where, file))
  setNotice("Artifact saved")
}

export function useArtifactManageData(manager: ArtifactManager, onClose: () => void) {
  const { api, where, file, readOnly } = manager
  const { scope, id: owner } = where
  const [source, setSource] = useState<ArtifactSource | null>(null)
  const [provenance, setProvenance] = useState<ArtifactHistory | null>(null)
  const [title, setTitle] = useState("")
  const [purpose, setPurpose] = useState("")
  const [name, setName] = useState("")
  /** The page whose delete was asked for and waits for a yes; never another one's. */
  const [deleting, setDeleting] = useState<string | null>(null)
  const [html, setHtml] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const [reload, setReload] = useState(0)

  const applySource = (read: ArtifactSource) => {
    setSource(read)
    setHtml(read.html)
    setTitle(read.meta.title)
    setPurpose(read.meta.purpose)
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: the reload counter is an explicit user retry
  useEffect(() => {
    let active = true
    const address = { scope, id: owner }
    Promise.all([api.artifactSource?.(address, file), fetchProvenance(api, address, file)])
      .then(([read, revisions]) => {
        if (!active || !read) return
        applySource(read)
        setProvenance(revisions)
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message)
      })
    return () => {
      active = false
    }
  }, [api, scope, owner, file, reload])

  const change = async (mutation: ArtifactMutation) => {
    if (!api.artifactMutate || busy || readOnly) return
    setBusy(true)
    setError(null)
    setNotice("")
    try {
      await applyArtifactMutation({
        manager,
        mutation,
        onClose,
        applySource,
        setProvenance,
        setNotice,
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the artifact")
    } finally {
      setBusy(false)
    }
  }

  return {
    source,
    provenance,
    title,
    setTitle,
    purpose,
    setPurpose,
    name,
    setName,
    sure: deleting === file,
    setSure: (yes: boolean) => setDeleting(yes ? file : null),
    html,
    setHtml,
    busy,
    error,
    setError,
    notice,
    reload: () => {
      setError(null)
      setReload((n) => n + 1)
    },
    change,
  }
}
