// Compact, icon-led inline Action Banner for active waiting tasks: amber rail + crisp icon +
// direct action button so approvals, questions, permissions, undelivered wakes, and blockers
// are never missed.

import {
  AlertCircleIcon,
  FactoryIcon,
  FileCheck2Icon,
  GitPullRequestIcon,
  HelpCircleIcon,
  type LucideIcon,
  MessageSquareIcon,
  PenLineIcon,
  PlayIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  TerminalIcon,
  ZapIcon,
} from "lucide-react"
import { type FormEvent, useEffect, useId, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { ApprovalDecision, PendingApproval } from "../../core/conversation/types.ts"
import { resolveTaskAttention } from "../../core/interaction-shell/attention.ts"
import { agentName } from "../../core/live/liveness.ts"
import type { TaskAttention } from "../../interaction/contracts.ts"
import type { RunWindow } from "../run-context.tsx"
import { type AttentionActions, openTarget } from "./attention-target.ts"
import "./attention-banner.css"

export type BannerPendingApproval = {
  run: RunWindow
  approval: PendingApproval
  answer: (approval: PendingApproval, decision: ApprovalDecision) => Promise<void>
  onFocusTerminal?: () => void
}

export function useTaskAttentionAction(opts: AttentionActions) {
  const {
    taskId,
    visibleTask,
    compact,
    outsideTask,
    hasInlineApproval = false,
    setPanel,
    onRail,
    showConversation,
    onStartBuild,
    onWake,
    onResume,
  } = opts
  const attention = resolveTaskAttention(visibleTask)
  const autoOpened = useRef<string | null>(null)
  const [waking, setWaking] = useState(false)
  useEffect(() => {
    if (
      attention?.target.surface !== "terminal" ||
      compact ||
      outsideTask ||
      (attention.kind === "permission" && hasInlineApproval)
    ) {
      autoOpened.current = null
      return
    }
    const key = `${taskId}:${attention.kind}:${attention.since}`
    if (autoOpened.current === key) return
    autoOpened.current = key
    setPanel?.("terminal")
    onRail(true)
  }, [attention, compact, hasInlineApproval, onRail, outsideTask, setPanel, taskId])

  const during = (work: () => Promise<void>) => {
    setWaking(true)
    void work().finally(() => setWaking(false))
  }
  const onAction = (item: TaskAttention) => {
    if (item.kind === "build-start" && onStartBuild) {
      onStartBuild()
    } else if (item.kind === "session-stalled" && onResume) {
      if (waking) return
      showConversation()
      during(onResume)
    } else if (item.target.surface === "wake") {
      if (onWake && !waking) during(onWake)
    } else {
      openTarget(item.target, opts)
    }
  }
  return { attention, onAction, waking }
}

type BannerMeta = { label: string; tone: NonNullable<TaskAttention["urgent"]>; Icon: LucideIcon }

const DEFAULT_META: BannerMeta = { label: "Needs you", tone: "amber", Icon: AlertCircleIcon }

const BANNER_META: Partial<Record<TaskAttention["kind"], BannerMeta>> = {
  "startup-prompt": { label: "Needs you", tone: "amber", Icon: TerminalIcon },
  permission: { label: "Permission", tone: "amber", Icon: TerminalIcon },
  "undelivered-wake": { label: "Wake-up", tone: "amber", Icon: ZapIcon },
  questions: { label: "Needs you", tone: "amber", Icon: MessageSquareIcon },
  "plan-calls": { label: "Needs you", tone: "amber", Icon: FileCheck2Icon },
  "plan-unwritten": { label: "Needs you", tone: "amber", Icon: PenLineIcon },
  "plan-approval": { label: "Needs you", tone: "amber", Icon: FileCheck2Icon },
  "build-start": { label: "Ready", tone: "amber", Icon: PlayIcon },
  "verify-approval": { label: "Needs you", tone: "amber", Icon: ShieldCheckIcon },
  "verify-need": { label: "Needs you", tone: "amber", Icon: HelpCircleIcon },
  "pr-attention": { label: "Needs you", tone: "amber", Icon: GitPullRequestIcon },
  "session-stalled": { label: "Stopped", tone: "danger", Icon: RotateCcwIcon },
  "factory-gate": { label: "Needs you", tone: "amber", Icon: ShieldCheckIcon },
  "factory-blocked": { label: "Blocked", tone: "danger", Icon: AlertCircleIcon },
  "factory-readiness": { label: "Setup", tone: "amber", Icon: FactoryIcon },
}

/** The page whose header holds each approval. */
const APPROVAL_PAGE: Partial<Record<TaskAttention["kind"], string>> = {
  "plan-approval": "plan",
  "verify-approval": "verify",
}

/** On its own page a decision is the header's: a line that leads to it would only repeat it. */
function decidedHere(
  { kind, target }: TaskAttention,
  viewed: string | null | undefined,
  stage: string | null | undefined,
): boolean {
  if (kind !== "factory-gate")
    return APPROVAL_PAGE[kind] !== undefined && APPROVAL_PAGE[kind] === viewed
  if (target.surface === "factory-stage") return target.stageId === stage
  return target.surface === "change-review" && viewed === "verify"
}

function wantsLine(approval: PendingApproval): string {
  if (approval.tool === "shell") return "run a command"
  if (approval.tool === "edit" || approval.tool === "write") return "edit a file"
  return `use ${approval.name}`
}

function InlinePermissionBanner({ pending }: { pending: BannerPendingApproval }) {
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

function BannerAction({
  attention,
  tone,
  waking,
  onAction,
}: {
  attention: TaskAttention
  tone: BannerMeta["tone"]
  waking: boolean
  onAction: () => void
}) {
  const isWake = attention.kind === "undelivered-wake"
  const starts = isWake || attention.kind === "session-stalled"
  const approves =
    attention.kind === "factory-gate" && /^approve$/i.test(attention.actionLabel.trim())
  const label = approves ? "Review changes" : attention.actionLabel
  return (
    <div className="ql-att-actions">
      <Button
        variant={tone === "danger" || isWake ? "default" : "outline"}
        size="sm"
        disabled={starts && waking}
        data-testid={isWake ? "wake-agent-button" : undefined}
        onClick={onAction}
      >
        {isWake && waking ? "Waking…" : label}
      </Button>
    </div>
  )
}

export function AttentionBanner({
  attention,
  onAction,
  waking = false,
  pendingApproval,
  viewed,
  stage,
}: {
  attention: TaskAttention | null
  /** The step on the page. */
  viewed?: string | null
  /** The factory's stage on the page. */
  stage?: string | null
  onAction: (attention: TaskAttention) => void
  waking?: boolean
  pendingApproval?: BannerPendingApproval | null
}) {
  if (pendingApproval) {
    return <InlinePermissionBanner key={pendingApproval.approval.id} pending={pendingApproval} />
  }
  if (attention === null) return null
  if (decidedHere(attention, viewed, stage)) return null
  const meta = BANNER_META[attention.kind] ?? DEFAULT_META
  const tone = attention.urgent ?? meta.tone
  const { label, Icon } = meta
  return (
    <div
      className="ql-att-banner"
      data-testid="attention-banner"
      data-attention-kind={attention.kind}
      data-tone={tone}
      role="status"
      aria-live="polite"
    >
      <span className="ql-att-rail" data-tone={tone} aria-hidden="true" />
      <div className="ql-att-left">
        <span className="ql-att-dot" data-tone={tone} aria-hidden="true" />
        <Icon className="ql-att-icon size-3.5" aria-hidden="true" />
        <span className="ql-att-label" data-tone={tone}>
          {label}
        </span>
        <span className="ql-att-summary" title={attention.summary}>
          {attention.summary}
        </span>
      </div>
      {/* The header's own Ask for the Plan stands right above. */}
      {attention.kind === "plan-unwritten" ? null : (
        <BannerAction
          attention={attention}
          tone={tone}
          waking={waking}
          onAction={() => onAction(attention)}
        />
      )}
    </div>
  )
}
