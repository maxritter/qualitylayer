// One task, or its Chat: which document its address opens, what its watcher counts as seen, and the page
// that shows it (task-view-content.tsx). Marking text, an artifact or code lines there opens the quick
// field, which sends to the task's session. In a narrow window the sidebar is a sheet.

import { useCallback, useMemo, useRef, useState } from "react"
import { artifactFileOfView } from "./artifact/TaskArtifact.tsx"
import { ChatPage } from "./chat/ChatPage.tsx"
import { viewFile } from "./DocPathChip.tsx"
import { useDocumentRecord } from "./docs/mode.ts"
import { defaultDoc, fileOf } from "./model.ts"
import { explicitAttention, stoppedBuildReason } from "./run-attention.ts"
import { type RunWindow, useOptionalRuns } from "./run-context.tsx"
import { buildRunForTask } from "./runs-api.ts"
import { TaskBarProvider } from "./shell/bar-slots.tsx"
import { TaskViewContent } from "./task-view-content.tsx"
import { type TaskViewProps, viewOf } from "./task-view-types.ts"
import { artifactViewing, ViewingProvider } from "./viewing.tsx"

export { defaultDoc }

function useTaskViewDocSelection(props: TaskViewProps) {
  const implicitPlan = useRef({
    task: props.task.id,
    hold: props.doc === null && props.task.stage === "plan",
  })
  if (implicitPlan.current.task !== props.task.id)
    implicitPlan.current = { task: props.task.id, hold: false }
  if (props.doc !== null || (props.task.stage !== "plan" && props.task.action !== "implement"))
    implicitPlan.current.hold = false
  else if (props.task.stage === "plan") implicitPlan.current.hold = true
  return props.doc === null && implicitPlan.current.hold && props.task.action === "implement"
    ? fileOf(props.task, "plan")
    : props.doc
}

function resolveViewingLocation(
  task: TaskViewProps["task"],
  selectedDoc: string | null,
  recordTaskId: string | undefined,
) {
  if (recordTaskId === task.id) return null
  const view = viewOf(task, selectedDoc)
  const artifact = artifactFileOfView(view)
  if (artifact !== null) return artifactViewing(artifact)
  const file = viewFile(task, view)
  return file?.exists ? { doc: file.name } : null
}

function resolveChatSnapshot(
  task: TaskViewProps["task"],
  handoffTask: string | undefined,
  snapshot: TaskViewProps["task"] | undefined,
) {
  if (task.type === "chat") return task
  if (!task.archived && handoffTask === task.id && snapshot?.id === task.id) return snapshot
  return undefined
}

const NO_RUNS: readonly RunWindow[] = []

/** The task as its page shows it: its build's agent stopped early while its session still runs. */
function useStoppedTask(task: TaskViewProps["task"], runs: readonly RunWindow[]) {
  const stopped = explicitAttention(task) ? null : stoppedBuildReason(runs, task.id)
  return useMemo(() => (stopped === null ? task : { ...task, stopped }), [task, stopped])
}

export function TaskView(props: TaskViewProps) {
  const [handoffTask, setHandoffTask] = useState<string>()
  const chatSnapshot = useRef<TaskViewProps["task"] | undefined>(undefined)
  if (props.task.type === "chat") chatSnapshot.current = props.task
  const handoffFlight = useCallback(
    (active: boolean) => {
      setHandoffTask((current) =>
        active ? props.task.id : current === props.task.id ? undefined : current,
      )
    },
    [props.task.id],
  )
  const chatTask = resolveChatSnapshot(props.task, handoffTask, chatSnapshot.current)
  const windows = useOptionalRuns()
  const task = useStoppedTask(props.task, windows?.runs ?? NO_RUNS)
  const record = useDocumentRecord()
  const eligible =
    (props.task.viewingEligible ?? props.task.session !== null) ||
    (windows?.runs.some((run) => buildRunForTask(run, props.task.id)) ?? false)
  const selectedDoc = useTaskViewDocSelection(props)
  const location = resolveViewingLocation(props.task, selectedDoc, record?.taskId)
  if (chatTask)
    return (
      <TaskBarProvider key={props.task.id}>
        <ChatPage
          archiveRequest={props.archiveRequest}
          onArchiveRequested={props.onArchiveRequested}
          version={props.version}
          onDeleted={() => props.go({ view: "home" })}
          task={chatTask}
          doc={props.doc}
          go={props.go}
          onHandoffFlight={handoffFlight}
          api={props.api}
          reload={props.reload}
          theme={props.theme}
          onCopy={props.onCopy}
          menu={props.menu}
          plainTerminal={props.plainTerminal}
          plainTerminalShown={props.plainTerminalShown}
        />
      </TaskBarProvider>
    )
  return (
    <ViewingProvider api={props.api} task={props.task.id} location={location} eligible={eligible}>
      <TaskViewContent {...props} task={task} doc={selectedDoc} />
    </ViewingProvider>
  )
}
