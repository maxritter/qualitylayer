// Whose defaults Standard shows, the person's or one repository's, and what a read or a save refused.
import { FolderGit2Icon, InfoIcon, TriangleAlertIcon, UserRoundIcon } from "lucide-react"
import { Button } from "../../components/ui/button.tsx"
import { Switch } from "../../components/ui/switch.tsx"
import type { FactoryStandardConfigProps } from "../FactoryStandardConfig.tsx"
import { RESET, type StandardDefaults } from "./use-standard-defaults.ts"

type Project = NonNullable<FactoryStandardConfigProps["project"]>

function ScopeBanner({ project }: { project: Project | null }) {
  return project ? (
    <div className="fac-cfg-banner" data-tone="repo">
      <FolderGit2Icon size={16} aria-hidden="true" />
      <b>{project.name} only</b>
      <span>Overrides your Standard defaults in this repository. Saved on this computer.</span>
    </div>
  ) : (
    <div className="fac-cfg-banner">
      <UserRoundIcon size={16} aria-hidden="true" />
      <b>Your personal Standard defaults</b>
      <span>
        Applies to every repository using Standard. Saved on this computer, never committed.
      </span>
    </div>
  )
}

/** The switch that gives one repository values of its own. */
function RepositoryOverride({
  project,
  defaults,
}: {
  project: Project
  defaults: StandardDefaults
}) {
  const { override, busy, canWrite, toggleOverride } = defaults
  if (!project.usesStandard)
    return (
      <div className="fac-cfg-ovr">
        <InfoIcon size={15} aria-hidden="true" />
        <span>
          {project.name} uses another factory
          <small>These values apply when a task there picks Standard.</small>
        </span>
      </div>
    )
  return (
    <div className="fac-cfg-ovr">
      <FolderGit2Icon size={15} aria-hidden="true" />
      <span>
        Override for this repository only
        <small>
          {override
            ? "Other repositories keep your defaults."
            : `Off: ${project.name} follows your defaults.`}
        </small>
      </span>
      <Switch
        checked={override}
        disabled={!canWrite || busy}
        aria-label={`Override for ${project.name} only`}
        onCheckedChange={(next) => void toggleOverride(next)}
      />
    </div>
  )
}

export function StandardScope({
  project,
  defaults,
}: {
  project: Project | null
  defaults: StandardDefaults
}) {
  return (
    <>
      <ScopeBanner project={defaults.override ? project : null} />
      {project ? <RepositoryOverride project={project} defaults={defaults} /> : null}
    </>
  )
}

/** A failed read, or else a save the server refused. */
export function StandardProblems({ defaults }: { defaults: StandardDefaults }) {
  const { loadError, load, rowErrors } = defaults
  const reset = rowErrors[RESET]
  if (loadError)
    return (
      <div className="fac-cfg-err" role="alert">
        <TriangleAlertIcon size={13} aria-hidden="true" />
        <span>{loadError}</span>
        <Button size="xs" variant="outline" onClick={() => void load()}>
          Retry
        </Button>
      </div>
    )
  if (Object.keys(rowErrors).length === 0) return null
  return (
    <div className="fac-cfg-err" role="alert" data-testid="standard-save-banner">
      <TriangleAlertIcon size={13} aria-hidden="true" />
      <span>
        {reset
          ? `Reset not saved. ${reset.message}`
          : "A change was not saved. The last saved value shows again."}
      </span>
    </div>
  )
}
