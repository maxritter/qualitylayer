// The Action Banner of a permission the agent waits for: what it wants to run, and Allow or Deny with a reason.

import { TerminalIcon } from "lucide-react"
import { type FormEvent, useEffect, useId, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { ApprovalDecision, PendingApproval } from "../../core/conversation/types.ts"
import { agentName } from "../../core/live/liveness.ts"
import type { RunWindow } from "../run-context.tsx"

export type BannerPendingApproval = {
  run: RunWindow
  approval: PendingApproval
  answer: (approval: PendingApproval, decision: ApprovalDecision) => Promise<void>
  onFocusTerminal?: () => void
}

function wantsLine(approval: PendingApproval): string {
  if (approval.tool === "shell") return "run a command"
  if (approval.tool === "edit" || approval.tool === "write") return "edit a file"
  return `use ${approval.name}`
}

export function InlinePermissionBanner({ pending }: { pending: BannerPendingApproval }) {
  const { run, approval, answer, onFocusTerminal } = pending
  const name = agentName(run.agent)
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
    } catch (cause) {
      setProblem(cause instanceof Error && cause.message ? cause.message : "It didn’t go through.")
      setSending(false)
    }
  }

  const submitDeny = (event: FormEvent) => {
    event.preventDefault()
    const message = (reason ?? "").trim()
    void send({ behavior: "deny", ...(message ? { message } : {}) })
  }

  const reasonInputRef = useRef<HTMLTextAreaElement | null>(null)
  const denying = reason !== null
  useEffect(() => {
    if (denying) reasonInputRef.current?.focus()
  }, [denying])

  const failed =
    problem !== undefined ? (
      <>
        <span className="ql-att-problem" role="alert">
          {problem}
        </span>
        <Button
          variant="outline"
          size="sm"
          disabled={sending}
          onClick={() => last && void send(last)}
        >
          Try again
        </Button>
      </>
    ) : null

  return (
    <div
      className="ql-att-banner ql-att-banner-expanded"
      data-testid="attention-permission"
      data-attention-kind="permission"
      data-tone="amber"
      role="status"
      aria-live="polite"
      aria-busy={sending}
    >
      <span className="ql-att-rail" data-tone="amber" aria-hidden="true" />
      <div className="ql-att-row">
        <div className="ql-att-left">
          <span className="ql-att-dot" data-tone="amber" aria-hidden="true" />
          <TerminalIcon className="ql-att-icon size-3.5" aria-hidden="true" />
          <span className="ql-att-label" data-tone="amber">
            Permission
          </span>
          <span className="ql-att-summary">
            {name} wants to {wantsLine(approval)}
          </span>
        </div>
        {onFocusTerminal ? (
          <div className="ql-att-actions">
            <Button variant="ghost" size="sm" onClick={onFocusTerminal}>
              Focus Terminal
            </Button>
          </div>
        ) : null}
      </div>
      {approval.target ? <pre className="ql-att-cmd">{approval.target}</pre> : null}
      {reason !== null ? (
        <form className="ql-att-deny" onSubmit={submitDeny}>
          <label htmlFor={field}>
            Tell {name} why <span>(optional)</span>
          </label>
          <textarea
            ref={reasonInputRef}
            id={field}
            rows={2}
            value={reason}
            disabled={sending}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="ql-att-actions">
            <Button type="submit" variant="destructive" size="sm" disabled={sending}>
              Deny
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={sending}
              onClick={() => {
                setReason(null)
                setProblem(undefined)
              }}
            >
              Back
            </Button>
            {failed}
          </div>
        </form>
      ) : (
        <div className="ql-att-actions">
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={sending}
            onClick={() => void send({ behavior: "allow", scope: "once" })}
          >
            Allow
          </Button>
          {approval.canAllowSession ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={sending}
              onClick={() => void send({ behavior: "allow", scope: "session" })}
            >
              Allow for this session
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={sending}
            onClick={() => {
              setReason("")
              setProblem(undefined)
            }}
          >
            Deny…
          </Button>
          {failed}
        </div>
      )}
    </div>
  )
}
