// A permission the agent asks for, drawn where the person is reading: what it wants to do, the one thing
// to decide on, and Allow, Allow for this session or Deny with an optional reason the agent reads.
import { type FormEvent, useId, useState } from "react"
import { focusOpened } from "@/components/ui/first-focus"
import { ScrollPre } from "@/components/ui/scroll-stop"
import type { ApprovalDecision, PendingApproval } from "../../../core/conversation/types.ts"
import { WhoMark } from "../../kit/WhoMark.tsx"

/** What the agent wants, by the kind of tool. */
function wants(approval: PendingApproval): string {
  if (approval.tool === "shell") return "run a command"
  if (approval.tool === "edit" || approval.tool === "write") return "edit a file"
  return `use ${approval.name}`
}

/** The quiet line that replaces the card once the answer went through. */
export function answerLine(decision: ApprovalDecision): string {
  if (decision.behavior === "deny") return "Denied by you"
  return decision.scope === "session"
    ? "Allowed by you · for this session"
    : "Allowed by you · once"
}

export function Approval({
  approval,
  agentName,
  answer,
  onAnswered,
}: {
  approval: PendingApproval
  agentName: string
  /** Sends the answer; rejects with a plain message when it did not go. */
  answer(approval: PendingApproval, decision: ApprovalDecision): Promise<void>
  onAnswered(approval: PendingApproval, decision: ApprovalDecision): void
}) {
  // null: the three buttons; a string: the reason being typed for a denial.
  const [reason, setReason] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string>()
  const [last, setLast] = useState<ApprovalDecision>()
  const field = useId()
  const send = async (decision: ApprovalDecision) => {
    setSending(true)
    setProblem(undefined)
    setLast(decision)
    try {
      await answer(approval, decision)
      onAnswered(approval, decision)
    } catch (cause) {
      setProblem(cause instanceof Error && cause.message ? cause.message : "It didn’t go through.")
      setSending(false)
    }
  }
  const deny = (event: FormEvent) => {
    event.preventDefault()
    const message = (reason ?? "").trim()
    void send({ behavior: "deny", ...(message ? { message } : {}) })
  }
  const failed =
    problem !== undefined ? (
      <>
        <span className="cv-ask-problem" role="alert">
          {problem}
        </span>
        <button
          type="button"
          className="q-btn sm"
          disabled={sending}
          onClick={() => last && void send(last)}
        >
          Try again
        </button>
      </>
    ) : null
  return (
    <section className="cv-ask" aria-label={`${agentName} needs approval`} aria-busy={sending}>
      <div className="cv-ask-tag">
        <WhoMark who="you" />
        {agentName} wants to {wants(approval)}
      </div>
      {approval.target ? (
        <ScrollPre name="What it asks for" className="cv-ask-cmd">
          {approval.target}
        </ScrollPre>
      ) : null}
      {reason !== null ? (
        <form className="cv-deny" onSubmit={deny}>
          <label htmlFor={field}>
            Tell {agentName} why <span>(optional)</span>
          </label>
          <textarea
            id={field}
            rows={2}
            value={reason}
            disabled={sending}
            ref={focusOpened}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="cv-ask-actions">
            <button type="submit" className="q-btn danger sm" disabled={sending}>
              Deny
            </button>
            <button
              type="button"
              className="q-btn quiet sm"
              disabled={sending}
              onClick={() => {
                setReason(null)
                setProblem(undefined)
              }}
            >
              Back
            </button>
            {failed}
          </div>
        </form>
      ) : (
        <div className="cv-ask-actions">
          <button
            type="button"
            className="q-btn primary sm"
            disabled={sending}
            onClick={() => void send({ behavior: "allow", scope: "once" })}
          >
            Allow
          </button>
          {approval.canAllowSession ? (
            <button
              type="button"
              className="q-btn sm"
              disabled={sending}
              onClick={() => void send({ behavior: "allow", scope: "session" })}
            >
              Allow for this session
            </button>
          ) : null}
          <button
            type="button"
            className="q-btn quiet sm"
            disabled={sending}
            onClick={() => {
              setReason("")
              setProblem(undefined)
            }}
          >
            Deny…
          </button>
          {failed}
        </div>
      )}
    </section>
  )
}
