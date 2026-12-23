// The project a guided Setup starts its first task in: a folder path, checked once the person pauses
// or leaves the field, with the repositories found in the agents' history and Choose… beside it.

import { CircleAlertIcon, FolderGit2Icon, LoaderCircleIcon } from "lucide-react"
import { type RefObject, useEffect } from "react"
import { Mark } from "../setup-parts.tsx"
import type { FoundProjects } from "../use-found-projects.ts"
import { offersHostActions } from "./framed.ts"
import { type FolderApi, type SettleProject, useProjectPath } from "./useProjectPath.ts"

const shortPath = (path: string) => path.replace(/^(\/Users|\/home)\/[^/]+(?=\/|$)/, "~")

/** The repositories the agents' history names, one press away. */
function FoundRepositories({
  found,
  typed,
  onPick,
}: {
  found: FoundProjects
  typed: string
  onPick: (path: string) => void
}) {
  if (!found.projects.length) return null
  return (
    <div className="q-machine-repositories">
      {found.projects.slice(0, 6).map((project) => (
        <button
          key={project.path}
          type="button"
          className="q-machine-chip"
          aria-pressed={typed === project.path}
          title={project.path}
          onClick={() => onPick(project.path)}
        >
          <FolderGit2Icon className="size-3" aria-hidden="true" />
          <span>{shortPath(project.path)}</span>
        </button>
      ))}
    </div>
  )
}

export function MachineProject({
  found,
  value,
  onChange,
  machine,
  api = {},
  settle: settleRef,
}: {
  found: FoundProjects
  /** The checked repository Start a task uses; empty until a path is checked. */
  value: string
  onChange: (checkout: string) => void
  /** The other computer's name; null on this computer. */
  machine: string | null
  api?: FolderApi
  /** Where Setup finds the field's last check, for Open QualityLayer. */
  settle?: RefObject<SettleProject | null>
}) {
  const { text, check, ok, type, now, choose, settle } = useProjectPath({
    value,
    onChange,
    machine,
    api,
  })
  useEffect(() => {
    if (settleRef) settleRef.current = settle
  })
  const canPick = offersHostActions() && api.pickProjectFolder !== undefined
  const bad = check.kind === "bad" && check.path === text.trim() ? check : null
  const where = machine === null ? "this computer" : machine
  return (
    <div className="q-onb-st" data-testid="machine-project">
      <Mark state={ok ? "ok" : "you"} />
      <span className="t">Project</span>
      <span className="r" />
      <div className="d">
        <div className="q-machine-path" data-invalid={bad ? true : undefined}>
          <FolderGit2Icon className="size-3.5" aria-hidden="true" />
          <input
            aria-label={`Project folder on ${where}`}
            aria-invalid={bad ? true : undefined}
            aria-describedby={bad ? "machine-project-error" : undefined}
            placeholder="~/code/your-repository"
            value={text}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => type(event.target.value)}
            onBlur={(event) => now(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") now(event.currentTarget.value)
            }}
          />
          {check.kind === "checking" ? (
            <LoaderCircleIcon className="size-3.5 q-machine-spin" aria-label="Checking" />
          ) : null}
          {canPick ? (
            <button type="button" className="q-btn sm quiet" onClick={() => void choose()}>
              Choose…
            </button>
          ) : null}
        </div>
        {bad ? (
          <p className="q-machine-error" id="machine-project-error" role="alert">
            <CircleAlertIcon className="size-3.5" aria-hidden="true" />
            {bad.line}
          </p>
        ) : null}
        <FoundRepositories found={found} typed={text.trim()} onPick={now} />
      </div>
    </div>
  )
}
