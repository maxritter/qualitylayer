import { Folder, GitBranch } from "lucide-react"
import { useState } from "react"
import type { ProjectFolder } from "../../server/projects-folders.ts"
import { browseRemoteFolders } from "./api.ts"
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
  const [listing, setListing] = useState<ProjectFolder | null>(null)
  const [browsing, setBrowsing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  async function load(nextPath?: string) {
    setBrowsing(true)
    setError("")
    try {
      const res = await browseRemoteFolders(project, machine, nextPath)
      setListing(res)
      setPath(res.checkout ?? res.path)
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

function FolderList({ listing, folders }: { listing: ProjectFolder; folders: RemoteFolders }) {
  const { parent, directories, checkout } = listing
  return (
    <div className="bb-folder-list">
      {checkout !== null && (
        <p className="bb-folder-here">
          <GitBranch size={13} />
          This folder is a Git repository
        </p>
      )}
      {parent && (
        <button type="button" className="bb-folder-item" onClick={() => void folders.load(parent)}>
          <Folder size={13} />
          ..
        </button>
      )}
      {directories.map((directory) => (
        <button
          key={directory.path}
          type="button"
          className="bb-folder-item"
          onClick={() => void folders.load(directory.path)}
        >
          <Folder size={13} />
          <span>{directory.name}</span>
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
