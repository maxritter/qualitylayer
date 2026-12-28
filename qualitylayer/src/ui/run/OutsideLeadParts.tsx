import { AppWindowIcon, SquareTerminalIcon } from "lucide-react"
import type { ReactNode } from "react"
import type { TaskDetail } from "../api.ts"
import { VerifyActivityTimeline } from "../shell/VerifyActivity.tsx"
import type { AgentTabTerminal } from "./AgentTab.tsx"
import {
  agentWord,
  type approvedWay,
  formatOutsideClock,
  type OutsideLeadRecord,
  sliceOf,
  stepLabel,
} from "./outside-lead-status.ts"

export function outsideHeading(
  task: TaskDetail,
  lead: OutsideLeadRecord,
  name: string,
  hasDecision: boolean,
  stopped: boolean,
) {
  if (hasDecision) return `${name} outside the App`
  if (stopped) return `${name} stopped outside the App`
  let action = lead.phase === "building" ? "Building" : "Planning"
  if (task.stage === "verify") action = "Verifying"
  if (task.type === "chat") action = "Chatting"
  if (task.type === "review") action = "Reviewing"
  return `${action} in ${name} outside the App`
}

export function outsideLeadLine({
  task,
  lead,
  name,
  approval,
  chosenLead,
  stopped,
}: {
  task: TaskDetail
  lead: OutsideLeadRecord
  name: string
  approval: "Plan" | "Verify" | null
  chosenLead: string | undefined
  stopped: boolean
}) {
  if (approval) {
    return `The ${approval} is ready for your decision. This session stays outside the App.`
  }
  if (chosenLead) return chosenLead
  if (stopped) return `Continue here, or start ${name} again in your own agent.`
  if (task.type === "chat" && lead.agent === "claude-code") {
    return "Claude Code’s questions can be answered here. Its history and progress show below."
  }
  return `${name} asks and waits outside the App. Its progress shows here.`
}

export function OutsideStatusCard({
  task,
  lead,
  name,
  now,
  status,
  statusLine,
  chosen,
}: {
  task: TaskDetail
  lead: OutsideLeadRecord
  name: string
  now: number
  status: { kind: string; word: string }
  statusLine: string
  chosen: ReturnType<typeof approvedWay>
}) {
  const building = lead.phase === "building"
  const slice = building && task.stage === "implement" ? sliceOf(task) : null
  return (
    <section className={`q-outside-card ${status.kind}`} aria-label="Status outside the App">
      <div className="q-outside-now" role="status">
        <i className={`q-outside-mark ${status.kind}`} aria-hidden="true" />
        <span>
          <b>{status.word}</b>
          {statusLine ? <small>{statusLine}</small> : null}
        </span>
      </div>
      <dl className="q-outside-facts">
        <dt>Step</dt>
        <dd>
          {stepLabel(chosen ? "implement" : task.stage)}
          {slice !== null ? ` · step ${slice.at} of ${slice.of}` : ""}
        </dd>
        <dt>Runs in</dt>
        <dd>Your own agent · {name}</dd>
        {building && task.planned ? (
          <>
            <dt>Planned</dt>
            <dd>
              In {agentWord(task.planned.agent)} ·{" "}
              {task.planned.where === "app" ? "App" : "your own agent"}
            </dd>
          </>
        ) : null}
        <dt>Folder</dt>
        <dd>
          <code title={lead.folder}>{lead.folder}</code>
        </dd>
      </dl>
      {task.stage === "verify" ? (
        <VerifyActivityTimeline task={task} now={now} />
      ) : lead.events.length > 0 ? (
        <ol className="q-outside-events" aria-label="Latest events">
          {lead.events.map((event) => (
            <li key={`${event.at}:${event.what}`}>
              <time dateTime={new Date(event.at).toISOString()}>
                {formatOutsideClock(event.at)}
              </time>
              <b>{event.what}</b>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  )
}

/** Continue it here: one agent builds at a time, so it waits for the outside session to stop first. */
export function ContinueButton({
  name,
  stopped,
  asked = false,
  continuing,
  busy = false,
  onContinue,
  onCancel,
}: {
  name: string
  stopped: boolean
  asked?: boolean
  continuing: boolean
  busy?: boolean
  onContinue: () => void
  onCancel: () => void
}) {
  if (continuing && !stopped) {
    return (
      <div className="q-outside-wait" role="status" data-testid="outside-wait">
        <p>
          <i className="q-outside-mark working" aria-hidden="true" />
          Waiting for {name} to stop. Stop it where it runs (Ctrl+C in a terminal); then it
          continues here.
        </p>
        <button type="button" className="q-link" onClick={onCancel}>
          Cancel
        </button>
      </div>
    )
  }
  return (
    <button
      type="button"
      className={`q-btn${stopped ? " primary" : ""} q-outside-continue`}
      disabled={busy}
      onClick={onContinue}
    >
      <AppWindowIcon size={14} aria-hidden="true" />
      {busy ? `Continuing ${name} here…` : asked ? "Answer here instead" : "Continue it here"}
    </button>
  )
}

export function OutsideLeadActions({
  continueNode,
  waitingToContinue,
  terminal,
}: {
  continueNode: ReactNode
  waitingToContinue: boolean
  terminal?: AgentTabTerminal
}) {
  return (
    <>
      {waitingToContinue ? continueNode : null}
      {(continueNode && !waitingToContinue) || terminal ? (
        <fieldset
          className="q-agent-tab-links q-outside-lead-actions"
          aria-label="Ways to continue"
        >
          {waitingToContinue ? null : continueNode}
          {terminal ? (
            <button type="button" className="q-agent-tab-link" onClick={terminal.open}>
              <SquareTerminalIcon size={14} aria-hidden="true" />
              {terminal.live ? "Return to the plain terminal" : "Open a plain terminal"}
            </button>
          ) : null}
        </fieldset>
      ) : null}
    </>
  )
}
