// Settings › General › New tasks › Repository overrides: one pinned repository, its factory and Follow default.

import { CornerLeftUpIcon, TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import type { Project } from "../api.ts"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import type { ProjectFacts } from "../sidebar/project-model.ts"
import {
  type FactoryCatalog,
  persist,
  pickOptions,
  RowProblem,
  type SaveSetting,
  useSavedChoice,
} from "./default-factory-parts.tsx"
import { Pick } from "./Rows.tsx"

/** A repository as a list shows it: its tile and name, and its folder when another shares the name. */
export function RepoName({ facts, path }: { facts: ProjectFacts; path?: boolean }) {
  return (
    <span className="q-dfo-who">
      <span className="q-dft-repo" title={facts.folder || facts.label}>
        <ProjectTile letters={facts.letters} color={facts.color} size="row" />
        <span className="q-dft-name">{facts.label}</span>
      </span>
      {path && facts.folder ? (
        // The end of a path tells checkouts apart: a long one is cut at its start.
        <small className="q-dfo-path" title={facts.folder}>
          <bdi>{facts.folder}</bdi>
        </small>
      ) : null}
    </span>
  )
}

export function PinRow({
  project,
  facts,
  saved,
  catalog,
  globalId,
  showPath,
  onChange,
  onSaved,
}: {
  project: Project
  facts: ProjectFacts
  saved: string
  catalog: FactoryCatalog
  globalId: string
  showPath: boolean
  onChange: SaveSetting
  onSaved: (projectId: string, value: string | null) => void
}) {
  const choice = useSavedChoice(saved)
  const [busy, setBusy] = useState(false)
  const options = catalog.optionsFor(project.id, choice.shown)
  const current = options.find((option) => option.id === choice.shown)
  const write = async (next: string | null) => {
    setBusy(true)
    const patch = { defaultFactory: { projects: { [project.id]: next } } }
    const refused =
      next === null
        ? await persist(onChange, patch).then((answer) => {
            if (answer !== null) choice.setError(answer)
            return answer
          })
        : await choice.choose(next, () => persist(onChange, patch))
    setBusy(false)
    if (refused === null) onSaved(project.id, next)
  }
  return (
    <li className="q-dfo-item" data-testid={`default-factory-repo-${project.id}`}>
      <span className="q-dfo-cell">
        <RepoName facts={facts} path={showPath} />
        {current?.origin === "missing" ? (
          <span className="q-dfo-note" data-tone="missing">
            <TriangleAlertIcon className="size-3" aria-hidden="true" />
            Factory unavailable
          </span>
        ) : choice.shown === globalId ? (
          <span className="q-dfo-note">Same as the default, kept if it changes</span>
        ) : null}
      </span>
      <Pick
        label={`Default factory for ${facts.label}`}
        value={choice.shown}
        options={pickOptions(options, globalId)}
        disabled={busy}
        onChange={(next) => void write(next)}
      />
      <button
        type="button"
        className="q-link q-dfo-follow"
        disabled={busy}
        aria-label={`Follow default for ${facts.label}`}
        onClick={() => void write(null)}
      >
        <CornerLeftUpIcon className="size-3.5" aria-hidden="true" />
        Follow default
      </button>
      {choice.error !== null ? (
        <span className="q-dfo-error">
          <RowProblem text={choice.error} testId={`default-factory-error-${project.id}`} />
        </span>
      ) : null}
    </li>
  )
}
