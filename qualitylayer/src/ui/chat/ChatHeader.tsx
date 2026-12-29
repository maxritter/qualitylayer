// A Chat's two rows, the same as a task's: its name, its agent and the one forward action; then the
// conversation and its code, with the switch between Conversation and Terminal on the right.

import { ListChecksIcon, MessagesSquareIcon } from "lucide-react"
import { useCallback } from "react"
import { Button } from "@/components/ui/button"
import type { TaskAgentControls } from "../agent-window/Dock.tsx"
import { useTerminalLayout } from "../agent-window/layout.tsx"
import type { Api, TaskDetail } from "../api.ts"
import { BoardLinks } from "../board/BoardLinks.tsx"
import type { Route } from "../hooks-route.ts"
import { closeCode, openReviewWorkspace, useCodeOpen } from "../review-workspace/open.ts"
import { useTaskCode } from "../review-workspace/useTaskCode.ts"
import type { AgentTabTerminal } from "../run/AgentTab.tsx"
import { BarTitle } from "../shell/BarTitle.tsx"
import { useTaskBar } from "../shell/bar-slots.tsx"
import { CodeTabButton, MarkdownTabButton } from "../shell/StepTrack.tsx"
import { TaskActions } from "../shell/TaskActions.tsx"
import { TaskListToggle } from "../shell/TaskListToggle.tsx"
import { useProjectFacts } from "../sidebar/look-context.tsx"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import { ChatAgentChip } from "./ChatAgentChip.tsx"
import "../shell/task-bar.css"

export type ChatHeaderProps = {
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
  /** The files saved in this Chat; absent until there is one. */
  markdown?: { open: boolean; onOpen(): void; onClose(): void } | undefined
}

function ConvertToTask({ task, onConvert }: Pick<ChatHeaderProps, "task" | "onConvert">) {
  return (
    <Button
      size="sm"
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
      <span className="tb-w3">Convert to task</span>
    </Button>
  )
}

/** The conversation, from the first changed file on the code, and what was saved as Markdown. */
function SecondRow({ task, markdown }: Pick<ChatHeaderProps, "task" | "markdown">) {
  const layout = useTerminalLayout()
  const files = useTaskCode(task.id)?.files ?? 0
  const open = useCodeOpen(task.id)
  const { place } = useTaskBar()
  const showCode = useCallback(() => openReviewWorkspace(task.id), [task.id])
  return (
    <div className="tb-steps" data-testid="chat-tabs">
      <nav aria-label="The Chat’s pages">
        <button
          type="button"
          className="tb-step"
          aria-current={open || markdown?.open ? undefined : "page"}
          onClick={() => {
            closeCode()
            markdown?.onClose()
          }}
        >
          <MessagesSquareIcon size={14} aria-hidden="true" />
          <span>Chat</span>
        </button>
        {files > 0 ? <CodeTabButton files={files} open={open} onOpen={showCode} /> : null}
        {markdown ? (
          <MarkdownTabButton
            open={markdown.open && !open}
            onOpen={() => {
              closeCode()
              markdown.onOpen()
            }}
          />
        ) : null}
      </nav>
      {/* The Dock draws the Conversation and Terminal switch here. */}
      <span ref={layout?.controls} className="q-chat-controls" hidden={open || markdown?.open} />
      <span ref={place.set} className="tb-tools" />
    </div>
  )
}

export function ChatHeader(props: ChatHeaderProps) {
  const { task, go, api, onCopy, menu } = props
  const project = useProjectFacts(task)
  const planned = task.docs.some(({ name, exists }) => name === "chat-plan.md" && exists)
  return (
    <div className="tb-bars" data-testid="chat-header">
      <header className="tb-head">
        {menu && !menu.compact ? (
          <TaskListToggle look="bar" task={task.id} onOpen={menu.onOpen} />
        ) : null}
        <ProjectTile letters={project.letters} color={project.color} label={project.label} />
        <span className="tb-project">{project.label} /</span>
        <BarTitle>{task.title}</BarTitle>
        {go && planned ? (
          <BoardLinks
            project={task.project}
            title={task.title}
            target={{ task: task.id, source: "plan" }}
            go={go}
          />
        ) : null}
        <span className="tb-space" />
        <ConvertToTask task={task} onConvert={props.onConvert} />
        <TaskActions
          key={task.id}
          task={task}
          api={api}
          reload={props.reload}
          version={props.version}
          onCopy={onCopy}
          onDeleted={props.onDeleted}
          onArchive={props.onArchive}
        />
        <ChatAgentChip
          task={task}
          controls={props.sessionControls}
          onCopy={onCopy}
          plainTerminal={props.plainTerminal}
          plainTerminalShown={props.plainTerminalShown}
        />
      </header>
      <SecondRow task={task} markdown={props.markdown} />
    </div>
  )
}
