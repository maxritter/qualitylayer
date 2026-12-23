// Which form the New task card takes on Home: open, one line while an agent works, or none.
import { type ReactNode, useEffect, useRef } from "react"
import type { TaskSummary } from "../api.ts"
import type { NewTaskCard } from "../new-task-card.ts"
import type { RunWindow } from "../run-context.tsx"
import { QuickTask, QuickTaskWaiting } from "./QuickTask.tsx"
import { quickTaskState } from "./quick-task-state.ts"

const lastProject = (tasks: readonly TaskSummary[]) =>
  [...tasks].sort((a, b) => b.created - a.created)[0]?.project

export function useHomeCard({
  card,
  cardOpen,
  tasks,
  project,
  slim,
  calm,
  unfiltered,
  onNewTask,
  runs,
}: {
  card: NewTaskCard | null | undefined
  cardOpen: boolean
  tasks: readonly TaskSummary[]
  project: string
  slim: boolean
  /** Nothing waits for the person. */
  calm: boolean
  unfiltered: boolean
  onNewTask: ((button: HTMLElement) => void) | undefined
  runs: readonly RunWindow[] | undefined
}): { composer: ReactNode; canStart: boolean } {
  // Someone still writing keeps the card when a task comes to need them.
  const offered = useRef(false)
  const writing = offered.current && Boolean(card?.prompt.trim())
  const state = calm || (unfiltered && writing) ? quickTaskState(card, runs) : "off"
  useEffect(() => {
    offered.current = state !== "off"
  }, [state])
  if (state === "off") return { composer: null, canStart: card?.runSupport?.canConfigure === true }
  if (state === "reading" || !card)
    return { composer: <QuickTaskWaiting slim={slim} />, canStart: true }
  const start = project || (card.selectedTarget ? undefined : lastProject(tasks))
  return {
    composer: (
      <QuickTask
        card={card}
        held={cardOpen}
        project={start}
        slim={slim}
        onFull={(button) => onNewTask?.(button)}
      />
    ),
    canStart: true,
  }
}
