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
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { resolveTaskAttention } from "../../core/interaction-shell/attention.ts"
import type { TaskAttention } from "../../interaction/contracts.ts"
import { type AttentionActions, openTarget } from "./attention-target.ts"
import { type BannerPendingApproval, InlinePermissionBanner } from "./InlinePermissionBanner.tsx"
import "./attention-banner.css"

export type { BannerPendingApproval }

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
