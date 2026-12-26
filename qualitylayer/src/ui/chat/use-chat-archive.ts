import { useRef, useState } from "react"
import type { TaskAgentControls } from "../agent-window/task-controls.ts"
import type { Api, TaskDetail } from "../api.ts"
import type { RunWindow } from "../run-context.tsx"
import { runTaskId } from "../runs-api.ts"

export const liveTaskRun = (runs: readonly RunWindow[], task: string) =>
  runs.find((run) => runTaskId(run) === task && !["stopped", "failed"].includes(run.status))
export const hasLiveTaskRun = (runs: readonly RunWindow[], task: string) =>
  liveTaskRun(runs, task) !== undefined

/** Shared confirmation state for archiving a workflow task whose managed session is still running. */
export function useArchiveConfirm(onConfirm: (taskId: string) => Promise<void>) {
  const [target, setTarget] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  const flight = useRef(false)
  return {
    open: target !== null,
    busy,
    problem,
    request: (taskId: string) => {
      setProblem(undefined)
      setTarget(taskId)
    },
    accept: async () => {
      if (target === null || flight.current) return
      flight.current = true
      setBusy(true)
      setProblem(undefined)
      try {
        await onConfirm(target)
        setTarget(null)
      } catch (error) {
        setProblem(error instanceof Error ? error.message : "Could not archive. Try again.")
      } finally {
        flight.current = false
        setBusy(false)
      }
    },
    close: (open: boolean) => {
      if (!open && !flight.current) {
        setTarget(null)
        setProblem(undefined)
      }
    },
  }
}

async function stopForArchive(live: boolean, controls: TaskAgentControls | undefined) {
  if (!live) return
  if (!controls?.canStop)
    throw new Error(
      "This window cannot stop the session. Open Terminal to take control, then try again.",
    )
  if (!(await controls.stop()))
    throw new Error("The session has not stopped. This task is not archived.")
}

export function useChatArchive({
  task,
  api,
  runs,
  controls,
  reload,
}: {
  task: Pick<TaskDetail, "id" | "archived">
  api: Pick<Api, "archive">
  runs: readonly RunWindow[]
  controls: TaskAgentControls | undefined
  reload(): void
}) {
  const [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [problem, setProblem] = useState<string>()
  const flight = useRef(false)
  const live = hasLiveTaskRun(runs, task.id)
  const change = async (target: boolean) => {
    if (flight.current) return
    flight.current = true
    setBusy(true)
    setProblem(undefined)
    try {
      if (target) await stopForArchive(live, controls)
      await api.archive(task.id, target)
      setConfirm(false)
      reload()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not archive. Try again.")
    } finally {
      flight.current = false
      setBusy(false)
    }
  }
  return {
    confirm,
    busy,
    problem,
    live,
    request: async () => {
      if (!task.archived && live) {
        setProblem(undefined)
        setConfirm(true)
      } else await change(!task.archived)
    },
    accept: () => change(true),
    close: (open: boolean) => {
      if (!flight.current) setConfirm(open)
    },
  }
}
