import { asksInChat } from "../core/interaction-shell/status.ts"
import { taskContextTarget } from "./agent-window/conversation/context-draft.ts"
import type { useAppPageController } from "./app-controller.ts"
import { TASK_RAIL } from "./app-layout.ts"
import type { useArtifactBinding } from "./app-workspace.ts"
import { artifactContextTarget } from "./artifacts/artifact-context.ts"
import { jumpToItem } from "./jump.ts"
import type { ForYouItem } from "./model.ts"
import { runAttention } from "./run-attention.ts"
import { unreachable } from "./Trouble.tsx"

export function deriveAppShellState(
  c: ReturnType<typeof useAppPageController>,
  artifactAddress: ReturnType<typeof useArtifactBinding>["artifactAddress"],
) {
  const { route, q, layout, streamed, runs } = c
  const allProjects = q.projects.data ?? []
  const opening =
    route.view === "task" ? q.allTasks.find((task) => task.id === route.id) : undefined
  const serverDown =
    streamed.disconnected || unreachable(q.tasks.error) || unreachable(q.open.error)
  const artifactMenu =
    !layout.navOpen && !layout.taskRail
      ? { compact: layout.compact, onOpen: () => layout.setNav("open") }
      : null
  const draftTarget =
    route.view === "task" && q.open.data?.id === route.id
      ? taskContextTarget(window.location.href, q.open.data)
      : route.view === "artifact" && artifactAddress?.scope === "project"
        ? artifactContextTarget(window.location.href, artifactAddress.id, artifactAddress.file)
        : undefined
  const gridTemplateColumns =
    layout.navOpen && !layout.compact
      ? `${layout.navWidth}px minmax(0,1fr)`
      : `${layout.taskRail ? TASK_RAIL : 0}px minmax(0,1fr)`
  const attentionItems = runAttention(
    { tasks: q.allTasks, project: c.project, agent: c.agent, now: Date.now() },
    runs?.runs ?? [],
  ).items
  const openHomeQuestionCount =
    q.homeQuestions.data?.filter((entry) => entry.question !== null).length ?? 0
  const attentionCount = attentionItems.length + openHomeQuestionCount
  return {
    allProjects,
    opening,
    serverDown,
    artifactMenu,
    draftTarget,
    gridTemplateColumns,
    attentionItems,
    attentionCount,
  }
}

export function jumpToNeedsYouItem(
  item: ForYouItem,
  c: Pick<ReturnType<typeof useAppPageController>, "runs" | "go" | "terminalLayout">,
): void {
  if (item.agentIssue) c.runs?.select(item.agentIssue.run)
  c.go(item.action.route)
  if (asksInChat(item.own.task, Date.now())) c.terminalLayout?.setPanel("terminal")
  if (item.focus) jumpToItem(item.focus)
}
