// The column beside the text: where the request goes, what goes out with it, and who is asked to review.

import { UserRoundIcon } from "lucide-react"
import type { ReactElement } from "react"
import { configuredReviewersOf } from "../../../../core/ship/publish-choices.ts"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"
import type { TaskDetail } from "../../../api.ts"
import { GoesOut, type Shown } from "./PublishWork.tsx"
import { Route } from "./Route.tsx"
import { Screenshots } from "./Screenshots.tsx"
import { targetsOf, type useFields } from "./sheet-draft.ts"

export function SheetSide({
  task,
  facts,
  fields,
  named,
  shown,
  onShow,
  disabled,
}: {
  task: TaskDetail
  facts: PublishFacts
  fields: ReturnType<typeof useFields>
  /** The screenshots the description still names. */
  named: string[]
  shown: Shown
  onShow: (shown: Shown) => void
  disabled: boolean
}): ReactElement {
  const reviewers = configuredReviewersOf(task)
  return (
    <aside className="cpr-side" aria-label="Where it goes and what goes out">
      <Route
        facts={facts}
        choice={fields.route}
        targets={targetsOf(task, facts)}
        locked={fields.locked}
        disabled={disabled}
        onChange={(change) => fields.setRoute((was) => ({ ...was, ...change }))}
      />
      <GoesOut
        facts={facts}
        message={fields.message}
        title={fields.title}
        shown={shown}
        onShow={onShow}
      />
      {facts.pictured ? (
        <Screenshots
          count={facts.pictured.pictures.filter(({ file }) => named.includes(file)).length}
          included={fields.screenshots}
          onInclude={fields.setScreenshots}
          disabled={disabled}
        />
      ) : null}
      {facts.how === "create" && reviewers.length > 0 ? (
        <p className="cpr-reviewers" data-testid="cpr-reviewers">
          <UserRoundIcon size={14} aria-hidden="true" />
          Asks {reviewers.join(", ")} for a review
        </p>
      ) : null}
    </aside>
  )
}
