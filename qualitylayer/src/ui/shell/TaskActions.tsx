// The task's ⋯ menu with what its rows open and do: the cost and delete dialogs, archive or restore, and
// Mark as merged.

import { type ReactNode, useRef, useState } from "react"
import { toast } from "sonner"
import type { TaskCost } from "../../core/cost/labels.ts"
import type { Api, TaskDetail } from "../api.ts"
import type { TaskCards } from "../board/use-task-card.ts"
import { ArchiveConfirmDialog } from "../chat/ChatPageDialogs.tsx"
import { hasLiveTaskRun, useArchiveConfirm } from "../chat/use-chat-archive.ts"
import { costWords } from "../cost-panel-parts.tsx"
import { useQuery } from "../hooks.ts"
import { useWatchOnly } from "../kit/WatchOnly.tsx"
import { useOptionalRuns } from "../run-context.tsx"
import { landingOf, prOpen } from "./lines.ts"
import { TaskActionDialog } from "./TaskActionDialog.tsx"
import { type MenuPanel, TaskMoreMenu } from "./TaskMoreMenu.tsx"

function useRunner(reload: () => void) {
  const [busy, setBusy] = useState(false)
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await action()
      reload()
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not finish. Try again.")
    } finally {
      setBusy(false)
    }
  }
  return { busy, run }
}

/** The task's cost: the one the page already has, else read once its panel opens. */
function useTaskCost(
  api: Api,
  task: string,
  version: number,
  known: TaskCost | null | undefined,
  wanted: boolean,
) {
  const given = known !== undefined
  const read = useQuery(
    () => (given || !wanted ? Promise.resolve(null) : api.cost(task)),
    [task, given, version, wanted],
  )
  return given ? { ...read, data: known, error: null } : read
}

export type TaskActionsProps = {
  task: TaskDetail
  api: Api
  version: number
  reload: () => void
  onCopy: (text: string, note: string) => void
  onDeleted?: (() => void) | undefined
  /** The page's own way to archive or restore (a Chat's). */
  onArchive?: (() => void | Promise<void>) | undefined
  cost?: TaskCost | null | undefined
  board?: TaskCards | undefined
  onBoard?: ((card?: string) => void) | undefined
  /** The open page's rows in the menu, before the ones it adds itself. */
  page?: ReactNode
  pageName?: string
}

/** Archive or restore; a task whose agent still runs asks first. */
function useTaskArchive(
  { task, api, reload, onDeleted, onArchive }: TaskActionsProps,
  run: ReturnType<typeof useRunner>["run"],
) {
  const windows = useOptionalRuns()
  const save = async (archived: boolean) => {
    await api.archive(task.id, archived)
    void windows?.refresh()
    if (archived) onDeleted?.()
  }
  const confirm = useArchiveConfirm(async () => {
    await save(true)
    reload()
  })
  const archive = () => {
    if (onArchive) return void onArchive()
    if (!task.archived && hasLiveTaskRun(windows?.runs ?? [], task.id)) confirm.request(task.id)
    else void run(() => save(!task.archived))
  }
  return { archive, confirm }
}

export function TaskActions(props: TaskActionsProps) {
  const { task, api, version, reload, onCopy, onDeleted, board, onBoard } = props
  const trigger = useRef<HTMLButtonElement | null>(null)
  const [panel, setPanel] = useState<MenuPanel | null>(null)
  const { busy, run } = useRunner(reload)
  const cost = useTaskCost(api, task.id, version, props.cost, panel === "cost")
  const { archive, confirm } = useTaskArchive(props, run)
  const landing = landingOf(task)
  const merges = landing !== null && !task.archived && !prOpen(task)
  const watchOnly = useWatchOnly()
  const markMerged = () =>
    void run(async () => {
      if (!landing?.scope) throw new Error("Open the task again before marking it as merged.")
      await api.markMerged(task.id, landing.scope)
    })
  const remove = () =>
    void run(async () => {
      if (!task.archived) await api.archive(task.id, true)
      await api.deleteTask(task.id)
      setPanel(null)
      onDeleted?.()
    })
  return (
    <>
      <TaskMoreMenu
        task={task}
        api={api}
        busy={busy}
        triggerRef={trigger}
        board={board}
        onBoard={onBoard}
        cost={props.cost ? costWords(props.cost.total) : undefined}
        page={props.page}
        {...(props.pageName ? { pageName: props.pageName } : {})}
        onCopy={onCopy}
        onPanel={setPanel}
        onArchive={archive}
        onMarkMerged={merges && !watchOnly ? markMerged : undefined}
      />
      <TaskActionDialog
        panel={panel}
        task={task}
        cost={cost}
        busy={busy}
        opener={trigger}
        onClose={() => setPanel(null)}
        onConfirmDelete={remove}
      />
      <ArchiveConfirmDialog
        open={confirm.open}
        busy={confirm.busy}
        problem={confirm.problem}
        keepLabel="Keep working"
        onClose={confirm.close}
        onAccept={confirm.accept}
      />
    </>
  )
}
