// What waits for the person on this task, and what each of its moves does: answer a permission, resume
// or wake the agent, open the step, stage or session that asks.

import { toast } from "sonner"
import { hasLiveTaskRun } from "./chat/use-chat-archive.ts"
import { viewedStep } from "./model.ts"
import { factoryStageDoc } from "./model-tabs.ts"
import { openReviewWorkspace } from "./review-workspace/open.ts"
import type { RunWindow } from "./run-context.tsx"
import { taskAgentRuns } from "./runs-api.ts"
import type { BannerPendingApproval } from "./shell/PermissionAnswer.tsx"
import { focusAgentInput, revealStageDecision, showAgentTerminal } from "./shell/reveal.ts"
import { useTaskAttentionAction } from "./shell/use-task-attention.ts"
import type { useTaskViewController } from "./task-view-controller.ts"
import type { TaskViewProps } from "./task-view-types.ts"

type Controller = ReturnType<typeof useTaskViewController>

function runsThisTask(run: RunWindow, task: string): boolean {
  return run.task === task || (run.purpose.kind === "task" && run.purpose.task === task)
}

/** The permission this task's session asks for, answered from the row beside its name. */
function bannerApprovalOf(props: TaskViewProps, c: Controller): BannerPendingApproval | null {
  const run = c.windows?.runs.find(
    (entry) => entry.pendingApproval !== undefined && runsThisTask(entry, c.task.id),
  )
  if (!run?.pendingApproval || !c.windows?.adapter.answerApproval) return null
  return {
    run,
    approval: run.pendingApproval,
    answer: async (approval, decision) => {
      await c.windows?.adapter.answerApproval?.(run, approval.id, decision)
      props.reload()
      void c.windows?.refresh()
    },
    onFocusTerminal: () => {
      c.terminalLayout?.setPanel("terminal")
      props.onRail(true)
      showAgentTerminal()
    },
  }
}

/** The task's last session, when it ended and can go on. */
function resumableRun(c: Controller): RunWindow | undefined {
  const last = taskAgentRuns(c.windows?.runs ?? [], c.task.id)[0]
  if (!last?.nativeSession || !last.canResume) return undefined
  return last.status === "stopped" || last.status === "failed" ? last : undefined
}

async function resumeSession(props: TaskViewProps, c: Controller, run: RunWindow) {
  try {
    await c.windows?.control(run.id, {
      action: "resume",
      mode: "continue",
      generation: run.generation,
    })
    props.reload()
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : "The session could not resume.")
  }
}

async function wakeAgent({ api, onCopy, reload }: TaskViewProps, c: Controller) {
  try {
    const res = await api.wakeTask(c.task.id)
    if (res.wake.status === "delivered") {
      toast.success(
        res.wake.mode === "resumed"
          ? "Continuing the agent’s session…"
          : "Wake-up delivered to the agent",
      )
    } else if (res.wake.status === "queued-for-external" && res.wake.copyCommand) {
      void onCopy(res.wake.copyCommand, "Wake command copied")
    } else {
      toast.message("No pending wake-up to deliver")
    }
    reload()
    void c.windows?.refresh()
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : "Could not wake the agent")
  }
}

function openStageDecision(
  props: TaskViewProps,
  c: Controller,
  stageId: string,
  attemptId: string | undefined,
) {
  const stage = c.task.factoryRun?.pinnedSpec.blueprint.stages[stageId]
  props.go({
    view: "task",
    id: c.task.id,
    doc: stage ? factoryStageDoc(c.task, stage) : c.view,
    stageId,
    // The live round needs no address: the page then follows it into the next round.
    ...(attemptId && attemptId !== c.task.factoryRun?.executingAttemptId ? { attemptId } : {}),
  })
  revealStageDecision()
}

export function useTaskAttention(props: TaskViewProps, c: Controller, startBuild: () => void) {
  const pendingApproval = bannerApprovalOf(props, c)
  const resumable = resumableRun(c)
  const action = useTaskAttentionAction({
    taskId: c.task.id,
    visibleTask: c.visibleTask,
    compact: c.compact,
    // Its prompt has a terminal here only while this App runs the session.
    outsideTask: !hasLiveTaskRun(c.windows?.runs ?? [], c.task.id),
    hasInlineApproval: pendingApproval !== null,
    setPanel: c.terminalLayout?.setPanel,
    onRail: props.onRail,
    showConversation: () => {
      c.sidebarState.showConversation()
      if (c.task.stopped !== undefined) focusAgentInput()
    },
    openStep: c.open,
    onReviewChange: () => {
      if (viewedStep(c.view) !== "verify") c.open("verify")
      openReviewWorkspace(c.task.id)
    },
    onOpenFactoryStage: (stageId, attemptId) => openStageDecision(props, c, stageId, attemptId),
    onOpenFactoryReadiness: (projectId, factoryId) => {
      props.go({ view: "factories", project: projectId, factoryId })
    },
    onRevealTurn: () => c.turnFocusState.revealQuestion(),
    onStartBuild: startBuild,
    ...(resumable ? { onResume: () => resumeSession(props, c, resumable) } : {}),
    onWake: () => wakeAgent(props, c),
  })
  return { ...action, pendingApproval }
}
