// Add override: a repository that follows the computer's default gets its own factory for new
// tasks. Two steps in one dialog whose top edge stays put: find the repository (its tile, name and
// folder), then its factory in Settings' own factory picker. Save override is the one action and
// waits for a factory; a refused save keeps both choices and says why. Arrows move through the
// repositories, Enter picks, Escape and Cancel close and focus returns to Add override.

import { ChevronRightIcon, SearchIcon } from "lucide-react"
import { type KeyboardEvent, type RefObject, useId, useRef, useState } from "react"
import { Dialog, DialogContent, DialogTitle, keepWhile } from "@/components/ui/dialog"
import type { Project } from "../api.ts"
import { ModelPick } from "../ModelPick.tsx"
import type { ProjectFacts } from "../sidebar/project-model.ts"
import { type FactoryCatalog, pickOptions, RowProblem } from "./default-factory-parts.tsx"
import { RepoName } from "./RepositoryOverrides.tsx"

/** Up and down move through the repositories, Home and End to the ends; up from the first, to the search. */
function moveThrough(event: KeyboardEvent<HTMLElement>, search: HTMLInputElement | null) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return
  const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")]
  const at = rows.indexOf(event.target as HTMLButtonElement)
  if (at < 0) return
  event.preventDefault()
  if (event.key === "ArrowUp" && at === 0) {
    search?.focus()
    return
  }
  const to =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? rows.length - 1
        : Math.min(rows.length - 1, Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)))
  rows[to]?.focus()
}

/**
 * Moves focus once the step has changed. The dialog takes focus back to itself in the frame after
 * the focused control leaves (the search, a repository row), so the move waits one frame more.
 */
function afterDialogFocus(move: () => void) {
  requestAnimationFrame(() => requestAnimationFrame(move))
}

export function AddOverrideDialog({
  open,
  onOpenChange,
  finalFocus,
  candidates,
  factsOf,
  catalog,
  globalId,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Add override, which takes focus again when the dialog closes. */
  finalFocus: RefObject<HTMLButtonElement | null>
  /** The repositories that follow the default. */
  candidates: readonly Project[]
  factsOf: (project: Project) => ProjectFacts
  catalog: FactoryCatalog
  globalId: string
  /** Saves the pin; answers why it was refused, null when kept (the dialog is then closed). */
  onSave: (projectId: string, factoryId: string) => Promise<string | null>
}) {
  const id = useId()
  const [query, setQuery] = useState("")
  const [chosen, setChosen] = useState<Project | null>(null)
  const [factory, setFactory] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLFieldSetElement>(null)
  const picker = useRef<HTMLDivElement>(null)

  const typed = query.trim().toLowerCase()
  const found = candidates.filter((project) => {
    const facts = factsOf(project)
    return (
      typed === "" ||
      facts.label.toLowerCase().includes(typed) ||
      facts.folder.toLowerCase().includes(typed)
    )
  })

  const choose = (project: Project) => {
    catalog.read(project.id)
    setChosen(project)
    setFactory("")
    setError(null)
    afterDialogFocus(() => picker.current?.querySelector("button")?.focus())
  }
  const back = () => {
    setChosen(null)
    setError(null)
    afterDialogFocus(() => search.current?.focus())
  }
  const save = async () => {
    if (chosen === null || factory === "" || saving) return
    setSaving(true)
    setError(null)
    const refused = await onSave(chosen.id, factory)
    setSaving(false)
    if (refused !== null) setError(refused)
  }

  const options =
    chosen === null
      ? []
      : catalog.optionsFor(chosen.id, undefined).filter((option) => option.origin !== "missing")

  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => keepWhile(saving, next, details, onOpenChange)}
    >
      <DialogContent
        className="q-dfo-dialog top-[max(16px,calc(50%-230px))] block w-[min(500px,calc(100vw-2rem))] max-w-none translate-y-0 gap-0 p-0 sm:max-w-none"
        showCloseButton={false}
        initialFocus={search}
        finalFocus={finalFocus}
        data-testid="add-override-dialog"
      >
        <DialogTitle className="q-dfo-dialog-title text-base leading-snug font-semibold">
          Add repository override
        </DialogTitle>
        {chosen === null ? (
          <>
            <label className="q-dfo-field-label" htmlFor={`${id}-find`}>
              Repository
            </label>
            <div className="q-dfo-search">
              <span className="pj-find">
                <SearchIcon className="size-[13px] shrink-0" aria-hidden="true" />
                <input
                  ref={search}
                  id={`${id}-find`}
                  type="search"
                  value={query}
                  placeholder="Find a repository"
                  autoComplete="off"
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                      event.preventDefault()
                      const rows = list.current?.querySelectorAll<HTMLButtonElement>("button")
                      rows?.[event.key === "ArrowDown" ? 0 : rows.length - 1]?.focus()
                    } else if (
                      event.key === "Enter" &&
                      found[0] !== undefined &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault()
                      choose(found[0])
                    }
                  }}
                />
              </span>
            </div>
            <fieldset
              ref={list}
              className="q-dfo-candidates"
              aria-label="Repositories following the default"
              onKeyDown={(event) => moveThrough(event, search.current)}
            >
              {found.map((project) => {
                const facts = factsOf(project)
                return (
                  <button
                    key={project.id}
                    type="button"
                    className="q-dfo-candidate"
                    data-testid={`override-candidate-${project.id}`}
                    onClick={() => choose(project)}
                  >
                    <RepoName facts={facts} path />
                    <ChevronRightIcon
                      className="q-dfo-candidate-next size-3.5"
                      aria-hidden="true"
                    />
                  </button>
                )
              })}
              {found.length === 0 ? (
                <p className="q-dfo-empty">No repository matches “{query.trim()}”.</p>
              ) : null}
            </fieldset>
            <footer className="q-dfo-dialog-foot">
              <button type="button" className="q-btn sm" onClick={() => onOpenChange(false)}>
                Cancel
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="q-dfo-chosen" data-testid="override-chosen">
              <RepoName facts={factsOf(chosen)} path />
              <button type="button" className="q-link" disabled={saving} onClick={back}>
                Change repository
              </button>
            </div>
            <div className="q-dfo-field" ref={picker}>
              <span className="q-dfo-field-label" id={`${id}-factory`}>
                Factory
              </span>
              <ModelPick
                label="Factory"
                look="setting"
                value={factory}
                placeholder="Choose a factory"
                disabled={saving}
                options={pickOptions(options, globalId)}
                onChange={setFactory}
              />
            </div>
            <p className="q-dfo-pin-note">
              This repository keeps this factory when the computer's default changes.
            </p>
            {error !== null ? (
              <p className="q-dfo-dialog-error">
                <RowProblem text={error} testId="add-override-error" />
              </p>
            ) : null}
            <footer className="q-dfo-dialog-foot">
              <button
                type="button"
                className="q-btn sm"
                disabled={saving}
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="q-btn primary sm"
                disabled={factory === "" || saving}
                onClick={() => void save()}
              >
                {saving ? "Saving…" : "Save override"}
              </button>
            </footer>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
