// What stands above a stop's page and is not the page's: what the person sent back, and after the approval its pull request and its Jira issue. Each draws nothing where it does not apply.

import { MessageSquareIcon } from "lucide-react"
import type { ReactElement } from "react"
import { UNSAID_REQUEST } from "../../../core/items.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { useNow } from "../../hooks.ts"
import { finalApproved } from "../../shell/landing-state.ts"
import { settledGates } from "../factory/stage-words.ts"
import { planNow, resultNow } from "../implement/build-now.ts"
import { WorkLead } from "../implement/WorkNow.tsx"
import { SkippedPageNote } from "../SkippedPageNote.tsx"
import type { StageView } from "../stage-view.ts"
import { JiraSyncCard } from "../verify/JiraSyncCard.tsx"
import { PullRequestList } from "../verify/PullRequestList.tsx"

/** The person's words when they last sent this stage back, on the round that took them up. */
function Remarks({ view: { attempt, attempts }, working }: { view: StageView; working: boolean }) {
  const rounds = attempt ? attempts.slice(0, attempts.indexOf(attempt) + 1) : []
  const said =
    rounds
      .map((each) => settledGates(each).flatMap((gate) => gate.remark ?? []))
      .findLast((remarks) => remarks.length > 0) ?? []
  return said.map((remark) => (
    <p key={remark} className="fs-remark">
      <MessageSquareIcon size={14} aria-hidden="true" />
      <span>
        <b>{working ? "You asked for changes." : "What you asked for."}</b>{" "}
        {remark === UNSAID_REQUEST ? null : remark}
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
  const { ticket } = task
  const now = useNow(surface === "plan" || surface === "verify", 5000)
  const approved = finalApproved(task)
  const lead =
    (surface === "plan" && planNow(task, view, now)) ||
    (surface === "verify" && !approved && resultNow(task, view, now))
  return (
    <>
      {lead ? <WorkLead at={lead} now={now} /> : null}
      {surface === "plan" || surface === "verify" ? (
        <SkippedPageNote task={task} surface={surface} />
      ) : null}
      {approved ? null : (
        <Remarks view={view} working={lead !== false && lead?.state === "working"} />
      )}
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
