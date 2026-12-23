// Which repository a factory goes to: the App's picker with each repository's tile, shared by New
// factory and Copy to a repository.
import { FolderGit2Icon } from "lucide-react"
import { FieldSelect } from "../kit/FieldSelect.tsx"
import { RepoTile } from "./FactoryScopeMenu.tsx"

export function FactoryRepoSelect({
  projects,
  value,
  onChange,
  disabled = false,
}: {
  projects: readonly { id: string; name: string }[]
  value: string
  onChange: (projectId: string) => void
  disabled?: boolean
}) {
  const chosen = projects.find((p) => p.id === value)
  const none = { value: "", label: "Add a project first" }
  return (
    <div className="fac-fld">
      <span>Repository</span>
      <FieldSelect
        label="Repository"
        value={value}
        disabled={disabled || projects.length === 0}
        icon={chosen ? <RepoTile {...chosen} /> : <FolderGit2Icon aria-hidden="true" />}
        options={
          projects.length === 0
            ? [none]
            : projects.map((p) => ({ value: p.id, label: p.name, icon: <RepoTile {...p} /> }))
        }
        onChange={onChange}
      />
    </div>
  )
}
