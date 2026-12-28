// What waits for the person on a task, and what the one button beside it does. A question in the
// agent's own terminal opens that terminal by itself, once for each time it asks.

import { useEffect, useRef, useState } from "react"
import { resolveTaskAttention } from "../../core/interaction-shell/attention.ts"
import type { TaskAttention } from "../../interaction/contracts.ts"
import { type AttentionActions, openTarget } from "./attention-target.ts"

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
