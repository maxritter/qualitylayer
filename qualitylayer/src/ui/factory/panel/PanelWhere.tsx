// Where a change goes, right under the title: said before the first edit, the same line for every kind
// of factory.
import { CheckIcon, FolderGit2Icon, InfoIcon, MonitorIcon, PackageIcon } from "lucide-react"
import { personalDir } from "../../../core/factory/personal-dir.ts"
import { Button } from "../../components/ui/button.tsx"
import { FactoryScopeMenu, type ScopeSection } from "../FactoryScopeMenu.tsx"
import { inGit } from "./panel-git.ts"
import type { PanelModel, RepositoryScope } from "./panel-model.ts"

const EVERY = "every repository"

export const scopeName = (scope: RepositoryScope | undefined): string =>
  scope?.repositories.find(({ id }) => id === scope.chosen)?.name ?? EVERY

function sections({ repositories, uses }: RepositoryScope): ScopeSection[] {
  const every: ScopeSection = {
    items: [{ value: "", label: EVERY, sub: "Your own values, never in Git", icon: MonitorIcon }],
  }
  if (repositories.length === 0) return [every]
  return [
    every,
    {
      head: "Only in one repository",
      items: repositories.map(({ id, name }) => ({
        value: id,
        label: name,
        repository: true,
        sub: `Uses ${uses(id).name}`,
      })),
    },
  ]
}

function Place({ model: { kind, spec, scope, own, readiness } }: { model: PanelModel }) {
  if (kind === "standard" && scope)
    return (
      <>
        <span>On this computer, for</span>
        <FactoryScopeMenu
          label="On this computer, for"
          value={scope.chosen}
          sections={sections(scope)}
          onChange={scope.onChoose}
          testId="standard-scope"
        />
      </>
    )
  if (personalDir(spec.relDir))
    return (
      <>
        <MonitorIcon size={14} aria-hidden="true" />
        <span>On this computer, for {EVERY}</span>
      </>
    )
  if (kind === "own" && own)
    return (
      <>
        <FolderGit2Icon size={14} aria-hidden="true" />
        <span className="fac-pan-words">
          In {inGit(readiness.gitVisibility) ? "Git with" : "the folder of"} {own.repository}
        </span>
      </>
    )
  return (
    <>
      <PackageIcon size={14} aria-hidden="true" />
      <span>Built in. Copy it to change it.</span>
    </>
  )
}

/** Values for a repository that starts its tasks with another factory. */
function OtherDefault({ scope }: { scope: RepositoryScope | undefined }) {
  if (!scope?.chosen) return null
  const { standard, name } = scope.uses(scope.chosen)
  if (standard) return null
  return (
    <p className="fac-pan-note">
      <InfoIcon size={14} aria-hidden="true" />
      <span>
        {scopeName(scope)} uses {name}. These values count when a task there picks Standard.
      </span>
    </p>
  )
}

function LoadProblem({ values: { loadError, reload } }: PanelModel) {
  if (loadError === null) return null
  return (
    <div className="fac-pan-note" role="alert" data-tone="bad">
      <InfoIcon size={14} aria-hidden="true" />
      <span>{loadError}</span>
      <Button size="xs" variant="outline" onClick={reload}>
        Try again
      </Button>
    </div>
  )
}

export function PanelWhere({ model, saved }: { model: PanelModel; saved: boolean }) {
  return (
    <>
      <div className="fac-pan-where">
        <Place model={model} />
        <span className="fac-pan-saved" role="status">
          {saved ? (
            <>
              <CheckIcon size={13} aria-label="Saved" />
              <span aria-hidden="true">Saved</span>
            </>
          ) : null}
        </span>
      </div>
      <OtherDefault scope={model.scope} />
      <LoadProblem {...model} />
    </>
  )
}
