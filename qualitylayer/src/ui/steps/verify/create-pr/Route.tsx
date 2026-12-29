// Where the pull request comes from and goes to: the branch (a new one with an editable name when the
// change stands on the base), the target, and whether it opens as a draft.

import { GitPullRequestDraftIcon, GitPullRequestIcon, LockIcon } from "lucide-react"
import { type ReactElement, useId } from "react"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"
import { Segmented } from "../../../Segmented.tsx"
import { GrowField } from "./GrowField.tsx"

export type RouteChoice = { branch: string; target: string; draft: boolean }

const KINDS = [
  { id: "draft" as const, label: "Draft", icon: <GitPullRequestDraftIcon aria-hidden="true" /> },
  { id: "ready" as const, label: "Ready", icon: <GitPullRequestIcon aria-hidden="true" /> },
]

export const bare = (name: string) => name.trim().replace(/^refs\/heads\//, "")

/** The places the push goes to that the head does not name already. */
const placesBeside = ({ destination, pushTo }: PublishFacts) =>
  pushTo.length === 1 && pushTo[0] === `${destination.host}/${destination.project}` ? [] : pushTo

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
  const targetId = useId()
  const places = placesBeside(facts)
  return (
    <div className="cpr-route" data-testid="cpr-branches">
      {facts.newBranch ? (
        <label className="cpr-label" htmlFor={branchId}>
          New branch
        </label>
      ) : (
        <span className="cpr-label">Branch</span>
      )}
      {facts.newBranch ? (
        <GrowField
          id={branchId}
          className="cpr-input cpr-mono"
          data-testid="cpr-new-branch"
          value={choice.branch}
          disabled={disabled}
          spellCheck={false}
          oneLine
          onValue={(branch) => onChange({ branch })}
        />
      ) : (
        <code>{facts.branch}</code>
      )}
      {facts.how === "create" ? (
        <>
          <label className="cpr-label" htmlFor={targetId}>
            Into
          </label>
          <input
            id={targetId}
            className="cpr-input cpr-mono"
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
          <span className="cpr-label">Opens as</span>
          {locked ? (
            <span className="cpr-locked">
              <LockIcon size={13} aria-hidden="true" />
              {choice.draft ? "Draft" : "Ready"}, set by this factory
            </span>
          ) : (
            <Segmented
              value={choice.draft ? "draft" : "ready"}
              options={KINDS.map((kind) => ({ ...kind, disabled }))}
              onChange={(kind) => onChange({ draft: kind === "draft" })}
              label="Open it as"
              size="sm"
            />
          )}
        </>
      ) : facts.remote ? (
        <>
          <span className="cpr-label">Into</span>
          <code>{choice.target}</code>
        </>
      ) : null}
      {places.length > 0 ? (
        <>
          <span className="cpr-label">Pushes to</span>
          <div className="grid gap-0.5" data-testid="cpr-push-to">
            {places.map((place) => (
              <code key={place}>{place}</code>
            ))}
          </div>
        </>
      ) : null}
    </div>
  )
}
