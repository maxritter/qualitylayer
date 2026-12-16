import { FileDiffIcon, ListChecksIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { TaskAgentControls } from "../agent-window/Dock.tsx"
import { useTerminalLayout } from "../agent-window/layout.tsx"
import type { Api, TaskDetail } from "../api.ts"
import { BoardLinks } from "../board/BoardLinks.tsx"
import type { Route } from "../hooks-route.ts"
import { openReviewWorkspace, useCodeSummary } from "../review-workspace/open.ts"
import type { AgentTabTerminal } from "../run/AgentTab.tsx"
import { TaskListToggle } from "../shell/TaskListToggle.tsx"
import { TaskActions } from "../shell/TaskTopBar.tsx"
import { ProjectOrigin, useProjectFacts } from "../sidebar/look-context.tsx"
import { ChatAgentChip } from "./ChatAgentChip.tsx"

/**
 * The Chat's one header, in the order every task, Chat and artifact header keeps: the task list
 * toggle while the list is hidden, the title and the view switch; then the agent, the labelled
 * actions, the icon utilities, More, Archive and Delete, and the approval slot (Convert to task).
 * The agent chip's menu is the session's only menu.
 */
export function ChatHeader({
  task,
  go,
  api,
  reload,
  version,
  onCopy,
  onDeleted,
  onArchive,
  onConvert,
  menu,
  sessionControls,
  plainTerminal,
  plainTerminalShown,
}: {
  task: TaskDetail
  go?: (route: Route) => void
  api: Api
  reload(): void
  version: number
  onCopy(text: string, note: string): void
  onDeleted?(): void
  onArchive(): void | Promise<void>
  onConvert(): void
  menu?: { compact: boolean; onOpen(): void } | null
  sessionControls?: TaskAgentControls
  plainTerminal?: AgentTabTerminal
  plainTerminalShown?: boolean
}) {
  const project = useProjectFacts(task)
  const layout = useTerminalLayout()
  const changes = useCodeSummary(task.id)
  const files = changes && changes.files > 0 ? changes.files : 0
  return (
    <header className="q-chat-top" data-testid="chat-header">
      {menu ? (
        <TaskListToggle
          look="plain"
          className="q-run-ib q-chat-nav"
          iconSize={16}
          onOpen={menu.onOpen}
        />
      ) : null}
      <div className="q-chat-title">
        <span className="q-chat-origin">
          <ProjectOrigin project={project} />
          <span aria-hidden="true">/</span>
        </span>
        <h1 title={task.title}>{task.title}</h1>
      </div>
      {go && task.docs.some(({ name, exists }) => name === "chat-plan.md" && exists) && (
        <BoardLinks
          project={task.project}
          title={task.title}
          target={{ task: task.id, source: "plan" }}
          go={go}
        />
      )}
      {/* The Dock draws the Conversation and Terminal switch here. */}
      <span ref={layout?.controls} className="q-chat-controls" />
      <ChatAgentChip
        task={task}
        controls={sessionControls}
        onCopy={onCopy}
        plainTerminal={plainTerminal}
        plainTerminalShown={plainTerminalShown}
      />
      <TaskActions
        task={task}
        api={api}
        reload={reload}
        version={version}
        onCopy={onCopy}
        onDeleted={onDeleted}
        onArchive={onArchive}
        directUtilities={
          <button
            type="button"
            className="q-btn quiet sm ir-task-icon q-chat-changes"
            aria-label={`View changes${files ? ` · ${files} files` : ""}`}
            title={`View changes${files ? ` · ${files} files` : ""}`}
            onClick={() => openReviewWorkspace(task.id, null)}
          >
            <FileDiffIcon size={16} aria-hidden="true" />
          </button>
        }
      />
      {/* The approval slot, framed as a workflow's Approve Plan is: the Chat's one forward action. */}
      <span className="ir-header-decisions q-chat-approval">
        <Button
          variant="outline"
          data-testid="convert-to-task"
          disabled={task.archived || task.stage === "abandoned"}
          title={
            task.archived
              ? "Restore the Chat to convert it"
              : "Turn this Chat into a Feature or Bugfix task"
          }
          onClick={onConvert}
        >
          <ListChecksIcon size={14} aria-hidden="true" />
          <span className="q-chat-convert-label">Convert to task</span>
        </Button>
      </span>
    </header>
  )
}
