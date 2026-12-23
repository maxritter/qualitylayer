// New task's branch, in one row: the current branch by name, or a new branch or worktree with its name
// beside it. Few people change it, so it reads as a value; Start the build keeps the wider LaunchBranch.

import { FolderGit2Icon, GitBranchIcon, GitBranchPlusIcon } from "lucide-react"
import { Input } from "@/components/ui/input"
import { ModelPick } from "../ModelPick.tsx"
import type { LaunchBranchResolved, LaunchBranchState, LaunchWorks } from "./LaunchBranch.tsx"
import "./launch-branch.css"

export function BranchPick({
  scope,
  state,
  resolved,
  current,
  disabled,
  onChange,
}: {
  scope: string
  state: LaunchBranchState
  resolved: LaunchBranchResolved
  /** The checkout's current branch, when it is known. */
  current: string | null
  disabled: boolean
  onChange: (patch: Partial<LaunchBranchState>) => void
}) {
  const worktree = state.works === "worktree"
  return (
    <div className="q-branch-pick" data-testid="launch-branch">
      <div className="q-branch-row">
        <ModelPick
          label={`${scope}: branch`}
          look="row"
          value={state.works}
          disabled={disabled}
          options={[
            {
              id: "checkout",
              name: current ? `Current branch · ${current}` : "Current branch",
              icon: <GitBranchIcon size={14} />,
            },
            { id: "branch", name: "New branch", icon: <GitBranchPlusIcon size={14} /> },
            {
              id: "worktree",
              name: "New worktree",
              hint: "A folder of its own; your checkout stays as it is",
              icon: <FolderGit2Icon size={14} />,
            },
          ]}
          onChange={(works) => onChange({ works: works as LaunchWorks })}
        />
        {state.works === "checkout" ? null : (
          <Input
            aria-label={`${scope}: ${worktree ? "worktree name" : "branch name"}`}
            aria-invalid={resolved.problem !== null}
            value={worktree ? resolved.name : resolved.branch}
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) =>
              onChange(
                worktree ? { nameEdit: event.target.value } : { branchEdit: event.target.value },
              )
            }
          />
        )}
      </div>
      {worktree && resolved.plan ? (
        <div className="q-launch-worktree-at" data-testid="new-task-worktree-plan">
          <span>Folder</span>
          <code title={resolved.plan.folder}>{resolved.plan.folder}</code>
          <span>Branch</span>
          <code title={resolved.plan.branch}>{resolved.plan.branch}</code>
        </div>
      ) : null}
    </div>
  )
}
