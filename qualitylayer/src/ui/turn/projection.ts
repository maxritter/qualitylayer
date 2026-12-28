// One publication updates the card, Home, navigation and notification consumers together.
import { useEffect, useMemo, useSyncExternalStore } from "react"
import { flattenItems, type Item, openCount } from "../../core/items.ts"
import { needsOf } from "../../core/needs.ts"
import { questionsOwed } from "../../core/task/questions-owed.ts"
import type { TurnSnapshot } from "../../interaction/contracts.ts"
import type { TaskDetail, TaskSummary } from "../api.ts"
import { BoundedCache } from "../bounded-cache.ts"

const snapshots = new BoundedCache<TurnSnapshot>(50, 8 * 1024 * 1024)
const serverTurns = new Set<string>()
const summaryVersions = new Map<string, string>()
const overlays = new Map<string, Map<symbol, (turn: TurnSnapshot) => TurnSnapshot>>()
const listeners = new Set<() => void>()
let version = 0
const notify = () => {
  version++
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const getVersion = () => version
export const storedTurn = (id: string) => snapshots.get(id) ?? null
export function foldingTurn(turn: TurnSnapshot): boolean {
  if (flattenItems(turn.items).some((item) => item.state === "open" && item.changedFrom))
    return false
  return (
    turn.batch !== null &&
    turn.questions.length === 0 &&
    turn.batch.links.some((link) => {
      const answer = turn.answered.findLast((a) => a.id === link.questionId)
      return (
        !answer ||
        !turn.receipts.some(
          (receipt) =>
            receipt.id === `${turn.batch?.id}:${link.questionId}:${answer.at}` &&
            receipt.state === "acted",
        )
      )
    })
  )
}
export function turnFor(id: string): TurnSnapshot | null {
  let turn = snapshots.get(id)
  if (!turn) return null
  for (const overlay of overlays.get(id)?.values() ?? []) turn = overlay(turn)
  return turn
}
export function publishTurn(id: string, turn: TurnSnapshot) {
  snapshots.set(id, turn)
  for (const key of serverTurns)
    if (!snapshots.has(key)) {
      serverTurns.delete(key)
      summaryVersions.delete(key)
    }
  notify()
}
export function publishServerTurn(id: string, turn: TurnSnapshot) {
  serverTurns.add(id)
  publishTurn(id, turn)
}
export function optimisticTurn(
  id: string,
  update: (turn: TurnSnapshot) => TurnSnapshot,
): () => void {
  const token = Symbol(id)
  const current = overlays.get(id) ?? new Map()
  current.set(token, update)
  overlays.set(id, current)
  notify()
  return () => {
    current.delete(token)
    if (current.size === 0) overlays.delete(id)
    notify()
  }
}
export function resetTurnProjection() {
  snapshots.clear()
  serverTurns.clear()
  summaryVersions.clear()
  overlays.clear()
  notify()
}
export function useTurnSnapshot(id: string): TurnSnapshot | null {
  useSyncExternalStore(subscribe, getVersion, getVersion)
  return turnFor(id)
}
export function projectTurnTask<T extends TaskSummary>(task: T): T {
  const turn = turnFor(task.id)
  if (!turn) return task
  const questions: Item[] = turn.questions.map((q) => ({
    id: `question:${q.id}`,
    step: q.gate === "final" ? "verify" : "plan",
    family: "answer",
    kind: "question",
    kindLabel: `Question ${q.number}`,
    what: q.question,
    answers: { options: [] },
    blocking: false,
    state: "open",
  }))
  const items = turn.items.filter((i) => i.kind !== "question")
  // Done means is agreed after the questions; the work still shows its full wording.
  const foldingAnswers = foldingTurn(turn)
  const waiting = turn.questions.length
    ? questions
    : foldingAnswers
      ? []
      : flattenItems(items).filter((i) => !i.children)
  return {
    ...task,
    items: [...questions, ...items],
    question: turn.questions[0] ?? null,
    answeredQuestions: turn.answered,
    openItems: openCount(waiting),
    questionsOpen: questionsOwed(turn.questions),
    needs: needsOf(waiting),
    ...(task.live
      ? {
          live: {
            ...task.live,
            question: turn.questions[0]
              ? {
                  number: turn.questions[0].number,
                  text: turn.questions[0].question,
                  ahead: turn.questions[0].ahead ?? null,
                  gate: turn.questions[0].gate ?? null,
                  front: turn.questions[0].front === true,
                  stopped: turn.questions[0].stopped?.at ?? null,
                  looking:
                    turn.questions[0].more?.taken !== undefined &&
                    turn.questions[0].more?.cancelled === undefined,
                }
              : null,
          },
        }
      : {}),
  }
}
export function useTurnTasks(tasks: TaskSummary[]): TaskSummary[] {
  const revision = useSyncExternalStore(subscribe, getVersion, getVersion)
  useEffect(() => {
    for (const task of tasks) {
      if (!serverTurns.has(task.id)) continue
      const signature = JSON.stringify([
        task.stage,
        task.archived,
        task.gate,
        task.openItems,
        task.needs,
        task.live?.question,
      ])
      if (summaryVersions.get(task.id) === signature) continue
      summaryVersions.set(task.id, signature)
      void import("./actions.ts").then(({ refreshTurn }) => refreshTurn(task.id)).catch(() => {})
    }
  }, [tasks])
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision invalidates the external turn store read by project
  return useMemo(() => tasks.map(projectTurnTask), [tasks, revision])
}
export function useTurnTask(task: TaskDetail): TaskDetail {
  const revision = useSyncExternalStore(subscribe, getVersion, getVersion)
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision invalidates the external turn store read by project
  return useMemo(() => projectTurnTask(task), [task, revision])
}
export function useTurnDetail(task: TaskDetail | null): TaskDetail | null {
  const revision = useSyncExternalStore(subscribe, getVersion, getVersion)
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision invalidates the external turn store read by project
  return useMemo(() => (task ? projectTurnTask(task) : null), [task, revision])
}
