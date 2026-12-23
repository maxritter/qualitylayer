// Where the pull request comes from and goes to: the branch (a new one with an editable name when the
// change stands on the base), the target, and whether it opens as a draft.

import { ArrowRightIcon, GitPullRequestDraftIcon, GitPullRequestIcon } from "lucide-react"
import { type ReactElement, useId } from "react"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"
import { Segmented } from "../../../Segmented.tsx"

export type RouteChoice = { branch: string; target: string; draft: boolean }

const KINDS = [
  { id: "draft" as const, label: "Draft", icon: <GitPullRequestDraftIcon aria-hidden="true" /> },
  { id: "ready" as const, label: "Ready", icon: <GitPullRequestIcon aria-hidden="true" /> },
]

export const bare = (name: string) => name.trim().replace(/^refs\/heads\//, "")

export function Route({
  facts,
  choice,
  targets,
  locked,
  disabled,
  onChange,
}: {
  facts: PublishFacts
  choice: RouteChoice
  targets: string[]
  /** The factory settles draft or ready. */
  locked: boolean
  disabled: boolean
  onChange: (next: Partial<RouteChoice>) => void
}): ReactElement {
  const listId = useId()
  const branchId = useId()
  const same = bare(choice.branch) === bare(choice.target)
  const create = facts.how === "create"
  return (
    <>
      <div className="cpr-row" data-testid="cpr-branches">
        {facts.newBranch ? <label htmlFor={branchId}>New branch</label> : <span>Branch</span>}
        <div className="cpr-route">
          {facts.newBranch ? (
            <input
              id={branchId}
              className="cpr-input cpr-new"
              data-testid="cpr-new-branch"
              title={bare(choice.branch)}
              value={choice.branch}
              disabled={disabled}
              spellCheck={false}
              onChange={(event) => onChange({ branch: event.target.value })}
            />
          ) : (
            <code>{facts.branch}</code>
          )}
          {create ? (
            <>
              <ArrowRightIcon size={14} aria-hidden="true" />
              <input
                className="cpr-input cpr-target"
                aria-label="Target branch"
                title={bare(choice.target)}
                list={listId}
                value={choice.target}
                disabled={disabled}
                spellCheck={false}
                onChange={(event) => onChange({ target: event.target.value })}
              />
              <datalist id={listId}>
                {targets.map((branch) => (
                  <option key={branch} value={branch} />
                ))}
              </datalist>
              <div className="cpr-kind" title={locked ? "Set by this factory" : undefined}>
                <Segmented
                  value={choice.draft ? "draft" : "ready"}
                  options={KINDS.map((kind) => ({ ...kind, disabled: locked || disabled }))}
                  onChange={(kind) => onChange({ draft: kind === "draft" })}
                  label="Open it as"
                  size="sm"
                />
              </div>
            </>
          ) : null}
        </div>
      </div>
      {facts.pushTo.length > 0 ? (
        <div className="cpr-row" data-testid="cpr-push-to">
          <span>Pushes to</span>
          <div className="cpr-places">
            {facts.pushTo.map((place) => (
              <code key={place}>{place}</code>
            ))}
          </div>
        </div>
      ) : null}
      {create && (bare(choice.target) === "" || same) ? (
        <p role="alert" className="cpr-alert">
          {same ? "The branch would target itself. " : ""}Choose another target branch.
        </p>
      ) : null}
    </>
  )
}
