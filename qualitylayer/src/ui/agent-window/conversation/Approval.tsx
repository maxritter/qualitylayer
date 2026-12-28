// A permission the agent asks for, drawn where the person is reading: what it wants to do, the one thing
// to decide on, and Allow, Allow with its rule or Deny with an optional reason the agent reads.
import { SquareTerminalIcon } from "lucide-react"
import { type FormEvent, useId, useState } from "react"
import { focusOpened } from "@/components/ui/first-focus"
import { ScrollPre } from "@/components/ui/scroll-stop"
import {
  type ApprovalAnswer,
  type ApprovalDecision,
  approvalCut,
  asksInTerminal,
  changeHidden,
  type PendingApproval,
  refusedWords,
  rememberedFor,
  rememberedRules,
  tooLongWords,
} from "../../../core/conversation/types.ts"
import { WhoMark } from "../../kit/WhoMark.tsx"
import { wantsWords } from "../../shell/PermissionAnswer.tsx"
import { AskedNotes, RememberWords } from "../../shell/permission-parts.tsx"

/** The quiet line that replaces the card once the answer went through. */
export function answerLine(
  decision: ApprovalDecision,
  approval: Pick<PendingApproval, "agent">,
): string {
  if (decision.behavior === "deny") return "Denied by you"
  return decision.scope === "session"
    ? `Allowed by you · ${rememberedFor(approval)}`
    : "Allowed by you · once"
}

/** What it asks for, whole; or, where it was cut, the way to where it can be read. */
function Asked({ approval }: { approval: PendingApproval }) {
  if (approvalCut(approval)) return <p className="cv-ask-cut">{tooLongWords(approval)}</p>
  return approval.target ? (
    <ScrollPre name="What it asks for" className="cv-ask-cmd">
      {approval.target}
    </ScrollPre>
  ) : null
}

/** Allow, once or for the session; what cannot be read here is only allowed in the terminal. */
function Allowing({
  approval,
  sending,
  onAllow,
  onTerminal,
}: {
  approval: PendingApproval
  sending: boolean
  onAllow(scope: "once" | "session"): void
  onTerminal(): void
}) {
  const cut = approvalCut(approval)
  const terminal = asksInTerminal(approval) ? (
    <button
      type="button"
      className={cut ? "q-btn primary sm" : "q-btn sm"}
      disabled={sending}
      onClick={onTerminal}
    >
      <SquareTerminalIcon size={13} aria-hidden="true" />
      Open terminal
    </button>
  ) : null
  if (cut) return terminal
  return (
    <>
      <button
        type="button"
        className="q-btn primary sm"
        disabled={sending}
        onClick={() => onAllow("once")}
      >
        Allow
      </button>
      {rememberedRules(approval) ? (
        <button
          type="button"
          className="q-btn sm tb-permit-remember"
          disabled={sending}
          onClick={() => onAllow("session")}
        >
          <RememberWords approval={approval} />
        </button>
      ) : null}
      {changeHidden(approval) ? terminal : null}
    </>
  )
}

export function Approval({
  approval,
  agentName,
  answer,
  onAnswered,
  onShowTerminal,
}: {
  approval: PendingApproval
  agentName: string
  /** Sends the answer; rejects with a plain message when it did not go. */
  answer(approval: PendingApproval, decision: ApprovalAnswer): Promise<void>
  onAnswered(approval: PendingApproval, decision: ApprovalDecision): void
  onShowTerminal(): void
}) {
  // null: the three buttons; a string: the reason being typed for a denial.
  const [reason, setReason] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string>()
  const [last, setLast] = useState<ApprovalAnswer>()
  const field = useId()
  const send = async (decision: ApprovalAnswer) => {
    setSending(true)
    setProblem(undefined)
    setLast(decision)
    try {
      await answer(approval, decision)
      // Handed back, the agent's own dialog asks in the terminal.
      if (decision.behavior === "terminal") onShowTerminal()
      else onAnswered(approval, decision)
    } catch (cause) {
      setProblem(refusedWords(decision, cause))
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
        {agentName} wants to {wantsWords(approval)}
      </div>
      <Asked approval={approval} />
      <AskedNotes approval={approval} />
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
          <Allowing
            approval={approval}
            sending={sending}
            onAllow={(scope) => void send({ behavior: "allow", scope })}
            onTerminal={() => void send({ behavior: "terminal" })}
          />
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
