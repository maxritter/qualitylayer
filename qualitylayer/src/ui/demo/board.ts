import type { BoardAction, BoardCard, BoardState } from "../../core/board/types.ts"
import type { TaskDetail } from "../api.ts"
import { applyBoardAction, recordActivity } from "./board-actions.ts"
import { seed } from "./board-data.ts"
import { addNeighbourCards, followWaitingTask, planSources } from "./board-linked.ts"
import { DemoRefusal } from "./refusal.ts"

/** The scheduled card the next free start takes: none while the board is paused or a plan is in work. */
function nextToPlan(board: BoardState): BoardCard | undefined {
  const planning = board.cards.some((entry) => entry.stage === "plan" && entry.state === "active")
  if (board.paused || planning) return undefined
  const shipped = new Set(
    board.cards.filter((entry) => entry.state === "shipped").map((entry) => entry.id),
  )
  return board.cards.find(
    (entry) =>
      entry.state === "scheduled" && (entry.dependsOn ?? []).every((id) => shipped.has(id)),
  )
}

export function createDemoBoard(deps: {
  changeTask?: (id: string, op: string) => void
  projects?: () => { id: string; name: string }[]
  tasks(): readonly TaskDetail[]
  location(project: string): string | undefined
  start(project: string, card: BoardCard): string
  /** The project whose board holds the example ideas and activity: acme/payments by default. */
  example?: string
}) {
  const records = new Map<string, BoardState>()
  const archived = new Map<string, BoardCard["state"]>()
  const example = deps.example ?? "pay"
  const initial = (project: string) => {
    const state = seed(project, example)
    if (deps.projects && project !== example) addNeighbourCards(state, project, deps.tasks())
    return state
  }
  const read = (project: string) => {
    const stored = records.get(project) ?? initial(project)
    if (deps.projects) followWaitingTask(stored, project, deps.tasks())
    const others = stored.sources?.filter(({ kind }) => kind !== "plan") ?? []
    return {
      ...stored,
      cwd: deps.location(project),
      sources: [...others, ...planSources(project, deps.tasks())],
    }
  }
  function pickup(project: string, board: BoardState) {
    const next = nextToPlan(board)
    if (!next) return
    next.task = deps.start(project, next)
    next.state = "active"
    next.stage = "plan"
    next.status = "Planning"
    next.live = { since: Date.now() }
  }
  function write(project: string, action: BoardAction) {
    const board = structuredClone(read(project))
    if (action.revision !== undefined && action.revision !== board.revision)
      throw new DemoRefusal("board-changed")
    board.revision++
    const change = applyBoardAction(board, action, { ...deps, project, archived })
    pickup(project, board)
    recordActivity(board, action, change)
    records.set(project, board)
    return board
  }
  return {
    projects: deps.projects,
    read,
    write,
    reset: () => {
      records.clear()
      archived.clear()
    },
  }
}
