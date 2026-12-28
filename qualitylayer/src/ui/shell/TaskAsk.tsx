// The one thing a task asks of the person, beside its name: away from the decision at the right end, so
// that Approve never reads as an answer to a permission.

import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { approvalCut } from "../../core/conversation/types.ts"
import type { TaskAttention } from "../../interaction/contracts.ts"
import type { StageTab } from "../model.ts"
import { type AskWords, askWords, type ReadsNow } from "./ask-words.ts"
import {
  type BannerPendingApproval,
  PermissionAnswer,
  PermissionWords,
} from "./PermissionAnswer.tsx"

/** What waits, and what its button does (use-task-attention.ts, task-view-attention.ts). */
export type TaskAsks = {
  attention: TaskAttention | null
  onAction: (attention: TaskAttention) => void
  waking: boolean
  pendingApproval: BannerPendingApproval | null
}

function Request({
  kind,
  tone,
  words,
  short,
  title,
  children,
}: Pick<AskWords, "tone" | "short"> & {
  kind: TaskAttention["kind"]
  words: ReactNode
  title: string | undefined
  children: ReactNode
}) {
  return (
    <span className="tb-ask" data-tone={tone} data-kind={kind} data-testid="task-ask">
      <i aria-hidden="true" />
      <span role="status" className="tb-ask-said" title={title}>
        <span className="tb-ask-words">{words}</span>
        <span className="tb-ask-short" aria-hidden="true">
          {short}
        </span>
      </span>
      {children}
    </span>
  )
}

function Left({ count, onShow }: { count: number; onShow: (origin: HTMLElement) => void }) {
  const words = count === 1 ? "1 thing for you" : `${count} things for you`
  return (
    <Request kind="questions" tone="amber" words={words} short={words} title={undefined}>
      <Button
        size="sm"
        variant="outline"
        data-testid="task-ask-action"
        onClick={(event) => onShow(event.currentTarget)}
      >
        Show
      </Button>
    </Request>
  )
}

/** Resuming and waking take a moment, and are not asked for twice. */
const STARTS = new Set<TaskAttention["kind"]>(["undelivered-wake", "session-stalled"])

export function TaskAsk({
  asks: { attention, onAction, waking, pendingApproval },
  reads,
  tabs,
  left,
}: {
  asks: TaskAsks
  reads: ReadsNow
  tabs: readonly StageTab[]
  /** What still waits on this page for the person, where nothing else is asked. */
  left?: { count: number; onShow: (origin: HTMLElement) => void } | undefined
}) {
  if (pendingApproval) {
    const { approval } = pendingApproval
    return (
      <Request
        kind="permission"
        tone="amber"
        words={<PermissionWords approval={approval} />}
        short="Permission"
        title={approvalCut(approval) ? undefined : approval.target}
      >
        <PermissionAnswer key={approval.id} pending={pendingApproval} />
      </Request>
    )
  }
  const said = attention === null ? null : askWords(attention, reads, tabs)
  if (attention === null || said === null) return left === undefined ? null : <Left {...left} />
  const { words, short, action, tone } = said
  const { kind } = attention
  const starting = waking && STARTS.has(kind)
  return (
    <Request kind={kind} tone={tone} words={words} short={short} title={words}>
      {action === null ? null : (
        <Button
          size="sm"
          variant="outline"
          disabled={starting}
          data-testid="task-ask-action"
          onClick={() => onAction(attention)}
        >
          {starting && kind === "undelivered-wake" ? "Waking…" : action}
        </Button>
      )}
    </Request>
  )
}
