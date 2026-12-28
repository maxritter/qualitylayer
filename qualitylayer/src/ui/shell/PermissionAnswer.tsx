// A permission the agent waits for, answered in the App: the whole command stands before any answer, so
// nobody allows what they cannot read. An answer that did not go through says so and can go again.

import { SquareTerminalIcon } from "lucide-react"
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  type ApprovalAnswer,
  type ApprovalDecision,
  approvalCut,
  asksInTerminal,
  changeHidden,
  type PendingApproval,
  refusedWords,
  rememberedRules,
  tooLongWords,
} from "../../core/conversation/types.ts"
import { agentName } from "../../core/live/liveness.ts"
import type { RunWindow } from "../run-context.tsx"
import { AskedNotes, RememberWords } from "./permission-parts.tsx"

export type BannerPendingApproval = {
  run: RunWindow
  approval: PendingApproval
  answer: (approval: PendingApproval, decision: ApprovalAnswer) => Promise<void>
  onFocusTerminal?: () => void
}

const EDITS = new Set<PendingApproval["tool"]>(["edit", "write"])
const COMMANDS = new Set<PendingApproval["tool"]>(["shell", "qualitylayer"])

/** "run a command", "edit a file", "use WebFetch": after "wants to". */
export function wantsWords({ tool, name }: Pick<PendingApproval, "tool" | "name">): string {
  if (COMMANDS.has(tool)) return "run a command"
  return EDITS.has(tool) ? "edit a file" : `use ${name}`
}

/** The row cuts what is long, and so does what is read out; the whole stands where it is answered. */
const ROW_CHARS = 200

/** The request in the row: "Asks to run gh pr create --fill". */
export function PermissionWords({ approval }: { approval: PendingApproval }): ReactNode {
  const { tool, name, target } = approval
  if (target === undefined || approvalCut(approval)) return `Asks to ${wantsWords(approval)}`
  const verb = COMMANDS.has(tool) ? "run" : EDITS.has(tool) ? "edit" : `use ${name} on`
  return (
    <>
      Asks to {verb}{" "}
      <code>{target.length > ROW_CHARS ? `${target.slice(0, ROW_CHARS)}…` : target}</code>
    </>
  )
}

function useAnswer({ approval, answer }: BannerPendingApproval, onTerminal: () => void) {
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [last, setLast] = useState<ApprovalAnswer | null>(null)
  const send = async (decision: ApprovalAnswer) => {
    setSending(true)
    setProblem(null)
    setLast(decision)
    try {
      await answer(approval, decision)
      if (decision.behavior === "terminal") onTerminal()
    } catch (cause) {
      setProblem(refusedWords(decision, cause))
      setSending(false)
    }
  }
  const again = () => {
    if (last !== null) void send(last)
  }
  return { sending, problem, setProblem, send, again }
}

function Deny({
  name,
  sending,
  onDeny,
  onBack,
}: {
  name: string
  sending: boolean
  onDeny: (message: string) => void
  onBack: () => void
}) {
  const [reason, setReason] = useState("")
  const field = useRef<HTMLTextAreaElement | null>(null)
  const id = useId()
  useEffect(() => field.current?.focus(), [])
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onDeny(reason.trim())
  }
  return (
    <form onSubmit={submit}>
      <label htmlFor={id}>
        Tell {name} why <span>(optional)</span>
      </label>
      <textarea
        ref={field}
        id={id}
        rows={2}
        value={reason}
        disabled={sending}
        onChange={(event) => setReason(event.target.value)}
      />
      <div className="tb-permit-answers">
        <Button type="submit" variant="destructive" size="sm" disabled={sending}>
          Deny
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={sending} onClick={onBack}>
          Back
        </Button>
      </div>
    </form>
  )
}

/** Allow, once or for the session; Deny in every case. What was cut cannot be allowed from here. */
function Answers({
  approval,
  sending,
  send,
  onDeny,
}: {
  approval: PendingApproval
  sending: boolean
  send: (decision: ApprovalDecision) => Promise<void>
  onDeny: () => void
}) {
  const allow = (scope: "once" | "session") => void send({ behavior: "allow", scope })
  const whole = !approvalCut(approval)
  return (
    <div className="tb-permit-answers">
      {whole ? (
        <Button size="sm" disabled={sending} onClick={() => allow("once")}>
          Allow
        </Button>
      ) : null}
      {rememberedRules(approval) ? (
        <Button
          size="sm"
          variant="outline"
          className="tb-permit-remember"
          disabled={sending}
          onClick={() => allow("session")}
        >
          <RememberWords approval={approval} />
        </Button>
      ) : null}
      <Button size="sm" variant={whole ? "ghost" : "outline"} disabled={sending} onClick={onDeny}>
        Deny…
      </Button>
    </div>
  )
}

/** The way to the agent's window; what is not read here is handed back to it, so that its own dialog asks. */
function ToTerminal({
  cut,
  sending,
  onOpen,
}: {
  cut: boolean
  sending: boolean
  onOpen: () => void
}) {
  return (
    <Button
      size="sm"
      variant={cut ? "default" : "ghost"}
      className="tb-permit-terminal"
      disabled={sending}
      onClick={onOpen}
    >
      <SquareTerminalIcon size={14} aria-hidden="true" />
      Open terminal
    </Button>
  )
}

export function PermissionAnswer({ pending }: { pending: BannerPendingApproval }) {
  const { run, approval, onFocusTerminal } = pending
  const cut = approvalCut(approval)
  const handsBack = cut || changeHidden(approval)
  const name = agentName(run.agent)
  const [open, setOpen] = useState(false)
  const [denying, setDenying] = useState(false)
  const showTerminal = () => {
    setOpen(false)
    onFocusTerminal?.()
  }
  const { sending, problem, setProblem, send, again } = useAnswer(pending, showTerminal)
  const deny = (on: boolean) => {
    setDenying(on)
    setProblem(null)
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) deny(false)
      }}
    >
      <PopoverTrigger
        render={<Button size="sm" variant="outline" data-testid="answer-permission" />}
      >
        Answer…
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        className="tb-permit"
        aria-label="Answer the permission"
        aria-busy={sending}
        data-testid="permission-answer"
      >
        <b>
          {name} wants to {wantsWords(approval)}
        </b>
        {cut ? <span>{tooLongWords(approval)}</span> : null}
        {approval.target && !cut ? <pre>{approval.target}</pre> : null}
        <AskedNotes approval={approval} />
        {denying ? (
          <Deny
            name={name}
            sending={sending}
            onDeny={(message) => void send({ behavior: "deny", ...(message ? { message } : {}) })}
            onBack={() => deny(false)}
          />
        ) : (
          <Answers approval={approval} sending={sending} send={send} onDeny={() => deny(true)} />
        )}
        {problem === null ? null : (
          <p className="tb-permit-problem" role="alert">
            <span>{problem}</span>
            <Button size="sm" variant="outline" disabled={sending} onClick={again}>
              Try again
            </Button>
          </p>
        )}
        {onFocusTerminal && asksInTerminal(approval) ? (
          <ToTerminal
            cut={cut}
            sending={handsBack && sending}
            onOpen={handsBack ? () => void send({ behavior: "terminal" }) : showTerminal}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
