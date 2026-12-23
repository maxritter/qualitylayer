// What stands above a stop's page and is not the page's: how the task runs, what the person sent back,
// and after the approval its pull request and its Jira issue. Each draws nothing where it does not apply.

import { MessageSquareIcon } from "lucide-react"
import type { ReactElement } from "react"
import type { Api, TaskDetail } from "../../api.ts"
import { settledGates } from "../factory/stage-words.ts"
import { SkippedPageNote } from "../SkippedPageNote.tsx"
import { IntakeRow } from "../small-change-parts.tsx"
import type { StageView } from "../stage-view.ts"
import { JiraSyncCard } from "../verify/JiraSyncCard.tsx"
import { PullRequestList } from "../verify/PullRequestList.tsx"

/** The person's words when they sent this stage back, on the round that takes them up. */
function Remarks({ view }: { view: StageView }) {
  const said = settledGates(view.attempt).flatMap((gate) => gate.remark ?? [])
  return said.map((remark) => (
    <p key={remark} className="fs-remark">
      <MessageSquareIcon size={14} aria-hidden="true" />
      <span>
        <b>You asked for changes.</b> {remark}
      </span>
    </p>
  ))
}

type Page = {
  task: TaskDetail
  api: Api | undefined
}

export function StopAbove({
  task,
  view,
  api,
  reload,
}: Page & {
  view: StageView
  reload: (() => void) | undefined
}): ReactElement {
  const { surface } = view
  const closed = task.archived || task.stage === "shipped" || task.stage === "abandoned"
  const planning = surface === "plan" && task.stage === "plan" && !closed
  const { ticket } = task
  return (
    <>
      {surface === "plan" || surface === "verify" ? (
        <SkippedPageNote task={task} surface={surface} />
      ) : null}
      {planning && task.intake != null && task.handedBack === undefined ? (
        <IntakeRow
          key={`${task.intake.pick}:${task.intake.chosen}`}
          intake={task.intake}
          taskId={task.id}
          api={api}
          reload={reload}
        />
      ) : null}
      <Remarks view={view} />
      {surface === "verify" ? <PullRequestList task={task} api={api} reload={reload} /> : null}
      {surface === "verify" && ticket?.kind === "jira" && ticket.url ? (
        <JiraSyncCard
          taskId={task.id}
          ticketKey={ticket.label.replace(/^Jira issue\s+/i, "") || ticket.label}
          ticketUrl={ticket.url}
          onSynced={reload}
        />
      ) : null}
    </>
  )
}
