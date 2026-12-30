import type { ProjectFolder } from "../server/projects.ts"
import type { ProjectFolderApi, ProjectTarget } from "./ProjectPicker.tsx"

export type PickedFolder = Pick<ProjectFolder, "path" | "checkout" | "canInitialize">

export type FolderFlowActions = {
  api: ProjectFolderApi | undefined
  sequence: React.RefObject<number>
  controller: React.RefObject<AbortController | null>
  setLoading: (loading: boolean) => void
  setFolder: (folder: PickedFolder | null) => void
  setManual: (manual: boolean) => void
  setProblem: (problem: string | null) => void
  setInitialize: (init: boolean) => void
  onBusy: (busy: boolean) => void
  onChange: (value: ProjectTarget) => void
  cancel: () => void
}

export async function commitFolderSelection(
  flow: FolderFlowActions,
  at: PickedFolder,
  init: boolean,
  token: number,
): Promise<void> {
  if (!flow.api) return
  const selected = await flow.api.chooseProjectFolder(at.path, init)
  if (token !== flow.sequence.current) return
  flow.onChange(selected)
  flow.cancel()
}

async function acceptFolderSelection(
  flow: FolderFlowActions,
  next: PickedFolder,
  token: number,
): Promise<void> {
  if (token !== flow.sequence.current) return
  flow.setFolder(next)
  flow.setInitialize(false)
  if (next.checkout) await commitFolderSelection(flow, next, false, token)
}

export async function beginFolderPick(
  flow: FolderFlowActions,
  loading: boolean,
  currentPath: string | undefined,
  hasHostActions: boolean,
): Promise<void> {
  if (!flow.api || loading) return
  const token = ++flow.sequence.current
  flow.controller.current?.abort()
  const control = new AbortController()
  flow.controller.current = control
  flow.setFolder(null)
  flow.setProblem(null)
  flow.setManual(false)
  flow.setLoading(true)
  flow.onBusy(true)
  try {
    if (!flow.api.pickProjectFolder || !hasHostActions) {
      flow.setManual(true)
      return
    }
    const picked = await flow.api.pickProjectFolder(currentPath, control.signal)
    if (token !== flow.sequence.current) return
    if (picked.kind === "cancelled") {
      flow.cancel()
      return
    }
    await acceptFolderSelection(flow, picked.folder, token)
  } catch (cause) {
    if (token === flow.sequence.current) {
      flow.setProblem(cause instanceof Error ? cause.message : "The folder could not be selected.")
      flow.setManual(true)
    }
  } finally {
    if (token === flow.sequence.current) flow.setLoading(false)
  }
}

export async function inspectFolderPath(
  flow: FolderFlowActions,
  loading: boolean,
  manual: boolean,
  at: string,
): Promise<void> {
  if (!flow.api || loading || !at.trim()) return
  const token = ++flow.sequence.current
  flow.setLoading(true)
  flow.setProblem(null)
  flow.onBusy(true)
  try {
    await acceptFolderSelection(flow, await flow.api.projectFolder(at.trim()), token)
  } catch (cause) {
    if (token === flow.sequence.current) {
      flow.setProblem(cause instanceof Error ? cause.message : "The folder could not be opened.")
      if (!manual) flow.onBusy(false)
    }
  } finally {
    if (token === flow.sequence.current) flow.setLoading(false)
  }
}

export async function initializeAndUseFolder(
  flow: FolderFlowActions,
  folder: PickedFolder | null,
  initialize: boolean,
  loading: boolean,
): Promise<void> {
  if (!folder || !initialize || loading) return
  const token = ++flow.sequence.current
  flow.setLoading(true)
  flow.setProblem(null)
  try {
    await commitFolderSelection(flow, folder, true, token)
  } catch (cause) {
    if (token === flow.sequence.current) {
      flow.setProblem(cause instanceof Error ? cause.message : "The folder could not be selected.")
    }
  } finally {
    if (token === flow.sequence.current) flow.setLoading(false)
  }
}

export function ManualFolderEntry({
  id,
  path,
  disabled,
  onPathChange,
  onInspect,
}: {
  id: string
  path: string
  disabled: boolean
  onPathChange: (next: string) => void
  onInspect: () => void
}) {
  return (
    <div className="q-project-actions">
      <label htmlFor={`${id}-path`}>Folder path</label>
      <input
        id={`${id}-path`}
        className="q-input"
        value={path}
        spellCheck={false}
        autoComplete="off"
        disabled={disabled}
        placeholder="Absolute folder path"
        onChange={(event) => onPathChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault()
            onInspect()
          }
        }}
      />
      <button
        type="button"
        className="q-btn"
        disabled={disabled || !path.trim()}
        onClick={onInspect}
      >
        Use folder
      </button>
    </div>
  )
}

export function GitInitPrompt({
  folder,
  initialize,
  loading,
  onToggle,
  onChoose,
}: {
  folder: PickedFolder
  initialize: boolean
  loading: boolean
  onToggle: (checked: boolean) => void
  onChoose: () => void
}) {
  return (
    <>
      <p className="q-project-path">{folder.path}</p>
      {folder.canInitialize ? (
        <label className="q-project-init">
          <input
            type="checkbox"
            checked={initialize}
            disabled={loading}
            onChange={(event) => onToggle(event.target.checked)}
          />
          Initialize Git in this empty folder
        </label>
      ) : (
        <p role="status">
          This folder has no Git repository. Choose a checkout or an empty folder to initialize.
        </p>
      )}
      {folder.canInitialize ? (
        <button
          type="button"
          className="q-btn primary"
          disabled={loading || !initialize}
          onClick={onChoose}
        >
          Initialize Git and use folder
        </button>
      ) : null}
    </>
  )
}
