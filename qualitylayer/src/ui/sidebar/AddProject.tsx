// Add a project, in two steps in a card under the list header's Add button: the folder (the same
// folder browser New task uses), which adds it, then the name it shows in the list and its color.
// Save appearance saves the look and closes; Keep defaults, Esc or a press outside leaves the look.

import { useEffect, useId, useRef, useState } from "react"
import type { ProjectColor } from "../../core/project-look.ts"
import type { Project } from "../api.ts"
import { offersHostActions } from "../machines/framed.ts"
import { type ProjectFolderApi, ProjectPicker, type ProjectTarget } from "../ProjectPicker.tsx"
import { useProjectLooks } from "./look-context.tsx"
import { ColorSwatches } from "./ProjectMenu.tsx"
import { defaultColor } from "./project-model.ts"

/** What the second step decides: the name in the list (null: the folder's own) and the color. */
export type AddedLook = { label: string | null; color: ProjectColor }

/** The last folder of a path: what the name field starts from. */
function folderName(path: string, fallback: string): string {
  const last = path.split(/[\\/]/).filter(Boolean).pop()
  return last ?? fallback
}

function useDismissAddProject(card: React.RefObject<HTMLDivElement | null>, onClose: () => void) {
  // Esc closes it; so does a press outside it and outside the Add buttons.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      if (document.querySelector('[data-slot$="-positioner"][data-open]')) return
      onClose()
    }
    const press = (event: PointerEvent) => {
      const at = event.target as Element | null
      if (at === null || card.current?.contains(at)) return
      if (at.closest('[data-add-project-toggle], [data-slot$="-positioner"][data-open]')) return
      onClose()
    }
    document.addEventListener("keydown", key)
    document.addEventListener("pointerdown", press)
    return () => {
      document.removeEventListener("keydown", key)
      document.removeEventListener("pointerdown", press)
    }
  }, [card, onClose])
}

function addProjectCardStyle(anchor: HTMLElement | null, compact: boolean): React.CSSProperties {
  const box = anchor?.getBoundingClientRect() ?? null
  const top = box === null ? 60 : Math.round(box.bottom + 6)
  const base: React.CSSProperties = compact
    ? { top, left: 8, right: 8 }
    : {
        top,
        left: Math.max(16, Math.min(Math.round(box?.left ?? 16), window.innerWidth - 436)),
        width: 420,
      }
  return { ...base, maxHeight: `calc(100dvh - ${top + 16}px)` }
}

function AddProjectNameForm({
  path,
  nameId,
  name,
  setName,
  color,
  setColor,
  problem,
  saving,
  onKeep,
  onSave,
}: {
  path: string
  nameId: string
  name: string
  setName: (name: string) => void
  color: ProjectColor
  setColor: (color: ProjectColor) => void
  problem: string | null
  saving: boolean
  onKeep: () => void
  onSave: () => void
}) {
  return (
    <form
      className="pj-add-form"
      onSubmit={(event) => {
        event.preventDefault()
        onSave()
      }}
    >
      <p className="pj-add-folder" title={path}>
        {path}
      </p>
      <label className="pj-add-field" htmlFor={nameId}>
        Name in the list
        <input
          id={nameId}
          className="q-input pj-add-name"
          value={name}
          maxLength={40}
          spellCheck={false}
          // biome-ignore lint/a11y/noAutofocus: the second step starts at its one text field
          autoFocus
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <ColorSwatches color={color} onPick={setColor} />
      {problem !== null ? (
        <p role="alert" className="q-run-error">
          {problem}
        </p>
      ) : null}
      <div className="pj-add-actions">
        <button type="button" className="q-btn" disabled={saving} onClick={onKeep}>
          Keep defaults
        </button>
        <button type="submit" className="q-btn primary" disabled={saving || name.trim() === ""}>
          Save appearance
        </button>
      </div>
    </form>
  )
}

/** The first step: the folder, which adds the project. */
function AddProjectFolder({
  projects,
  folderApi,
  canChoose,
  onChoose,
  onCancel,
}: {
  projects: Project[]
  folderApi: ProjectFolderApi | undefined
  canChoose: boolean
  onChoose: (picked: ProjectTarget) => void
  onCancel: () => void
}) {
  const [browsing, setBrowsing] = useState(false)
  return (
    <>
      <p className="pj-add-lead">
        {offersHostActions()
          ? "A repository on this computer. Its tasks group under it. A project also appears by itself when you start a task in a repository."
          : "A repository on this machine. Type its folder’s path. Its tasks group under it."}
      </p>
      <ProjectPicker
        projects={projects}
        value={null}
        onChange={onChoose}
        api={folderApi}
        canChoose={canChoose}
        disabled={false}
        onBusy={setBrowsing}
        folderAction="Add this project"
      />
      <div className="pj-add-actions">
        <button type="button" className="q-btn" disabled={browsing} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </>
  )
}

export function AddProject({
  projects,
  folderApi,
  canChoose,
  anchor,
  compact,
  onClose,
  onAdd,
}: {
  projects: Project[]
  folderApi?: ProjectFolderApi
  /** Whether this window may choose folders (the App, or a browser it opened). */
  canChoose: boolean
  /** The list header's Add button the card hangs under. */
  anchor: HTMLElement | null
  /** A narrow window: a sheet under the top bar. */
  compact: boolean
  onClose: () => void
  /** Save the project's look. A rejection is shown in the card and the card stays open. */
  onAdd: (project: Project, look: AddedLook) => Promise<void>
}) {
  const [target, setTarget] = useState<ProjectTarget | null>(null)
  const looks = useProjectLooks()
  const [name, setName] = useState("")
  const [color, setColor] = useState<ProjectColor>("slate")
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const card = useRef<HTMLDivElement | null>(null)
  const titleId = useId()
  const nameId = useId()

  const choose = (picked: ProjectTarget) => {
    setTarget(picked)
    setName(
      looks.projects[picked.project.id]?.label?.trim() ||
        folderName(picked.path, picked.project.name),
    )
    setColor(defaultColor(picked.project.id))
    setProblem(null)
  }
  const typedLook = (project: Project): AddedLook => {
    const label = name.replace(/\s+/g, " ").trim()
    return { label: label === "" || label === project.name ? null : label, color }
  }
  const save = async (look?: AddedLook) => {
    if (target === null || saving) return
    setSaving(true)
    setProblem(null)
    try {
      await onAdd(target.project, look ?? typedLook(target.project))
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "The appearance could not be saved.")
      setSaving(false)
    }
  }

  // A project hidden from the list comes back with the look it had; any other is already in the list.
  const keep = () => {
    const kept = target ? looks.projects[target.project.id] : undefined
    if (target === null || kept?.hidden !== true) return onClose()
    void save({
      label: kept.label ?? null,
      color: kept.color ?? defaultColor(target.project.id),
    })
  }

  useDismissAddProject(card, keep)

  return (
    <div
      ref={card}
      className="pj-add"
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-testid="add-project"
      data-step={target === null ? "folder" : "name"}
      style={addProjectCardStyle(anchor, compact)}
    >
      <div className="pj-add-h">
        <b id={titleId}>{target === null ? "Add a project" : "Project added"}</b>
        <span className="flex-1" />
        <button type="button" className="q-link" title="Close · Esc" onClick={keep}>
          Close · Esc
        </button>
      </div>
      {target === null ? (
        <AddProjectFolder
          projects={projects}
          folderApi={folderApi}
          canChoose={canChoose}
          onChoose={choose}
          onCancel={onClose}
        />
      ) : (
        <AddProjectNameForm
          path={target.path}
          nameId={nameId}
          name={name}
          setName={setName}
          color={color}
          setColor={setColor}
          problem={problem}
          saving={saving}
          onKeep={keep}
          onSave={() => void save()}
        />
      )}
    </div>
  )
}
