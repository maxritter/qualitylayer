import { Folder } from "lucide-react"
import { useState } from "react"
import { browseRemoteFolders, type RemoteFolderListing } from "./api.ts"
import { BoardButton } from "./BoardParts.tsx"

export type RemoteFolders = ReturnType<typeof useRemoteFolders>

/** Browsing another machine for the project's folder, and saving the one chosen. */
export function useRemoteFolders(
  project: string,
  machine: string,
  onSaveCheckout?: (machineId: string, checkout: string) => Promise<void>,
) {
  const [open, setOpen] = useState(false)
  const [path, setPath] = useState("")
  const [listing, setListing] = useState<RemoteFolderListing | null>(null)
  const [browsing, setBrowsing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  async function load(nextPath?: string) {
    setBrowsing(true)
    setError("")
    try {
      const res = await browseRemoteFolders(project, machine, nextPath)
      setListing(res)
      setPath((current) => current || res.path)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not browse folders.")
    } finally {
      setBrowsing(false)
    }
  }

  async function save(checkout: string) {
    const trimmed = checkout.trim()
    if (!trimmed || !onSaveCheckout) return
    setSaving(true)
    setError("")
    try {
      await onSaveCheckout(machine, trimmed)
      setOpen(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save folder.")
    } finally {
      setSaving(false)
    }
  }

  function toggle() {
    setOpen(!open)
    if (!open && !listing) void load()
  }

  return { open, toggle, path, setPath, listing, browsing, saving, error, load, save }
}

function FolderList({
  listing,
  folders,
}: {
  listing: RemoteFolderListing
  folders: RemoteFolders
}) {
  const { parent, entries } = listing
  return (
    <div className="bb-folder-list">
      {parent && (
        <button type="button" className="bb-folder-item" onClick={() => void folders.load(parent)}>
          <Folder size={13} />
          ..
        </button>
      )}
      {entries.map((entry) => (
        <button
          key={entry.path}
          type="button"
          className="bb-folder-item"
          onClick={() =>
            entry.checkout ? folders.setPath(entry.path) : void folders.load(entry.path)
          }
        >
          <Folder size={13} />
          <span>{entry.name}</span>
          {entry.checkout && <small>Git repo</small>}
        </button>
      ))}
    </div>
  )
}

export function FolderPicker({ name, folders }: { name: string; folders: RemoteFolders }) {
  const { path, listing, error } = folders
  return (
    <div className="bb-target-picker">
      <div className="bb-row">
        <input
          aria-label={`Folder path on ${name}`}
          placeholder="/path/to/repository"
          value={path}
          onChange={(e) => folders.setPath(e.target.value)}
        />
        <BoardButton
          primary
          disabled={folders.saving || !path.trim()}
          onClick={() => void folders.save(path)}
        >
          Use this folder
        </BoardButton>
      </div>
      {error && !folders.browsing && <p className="bb-error">{error}</p>}
      {listing && <FolderList listing={listing} folders={folders} />}
    </div>
  )
}
