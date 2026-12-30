// Which repository a factory goes to: the App's picker with each repository's tile, shared by New
// factory, Copy to a repository and the switch of an automation.
import { FolderGit2Icon } from "lucide-react"
import { FieldSelect } from "../kit/FieldSelect.tsx"
import { RepoTile } from "./FactoryScopeMenu.tsx"

type RepoChoice = {
  projects: readonly { id: string; name: string }[]
  value: string
  onChange: (projectId: string) => void
  disabled?: boolean
}

/** The picker alone; `unchosen` names it while no repository is picked. */
export function FactoryRepoPick({
  projects,
  value,
  onChange,
  disabled = false,
  unchosen,
}: RepoChoice & { unchosen?: string }) {
  const chosen = projects.find((p) => p.id === value)
  const named = projects.map((p) => ({ value: p.id, label: p.name, icon: <RepoTile {...p} /> }))
  const none = projects.length === 0 ? "Add a project first" : chosen ? undefined : unchosen
  return (
    <FieldSelect
      label="Repository"
      value={value}
      disabled={disabled || projects.length === 0}
      icon={chosen ? <RepoTile {...chosen} /> : <FolderGit2Icon aria-hidden="true" />}
      options={none === undefined ? named : [{ value: "", label: none }, ...named]}
      onChange={onChange}
    />
  )
}

export function FactoryRepoSelect(choice: RepoChoice) {
  return (
    <div className="fac-fld">
      <span>Repository</span>
      <FactoryRepoPick {...choice} />
    </div>
  )
}
