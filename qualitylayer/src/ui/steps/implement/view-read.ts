// What the page reads out of a build's view: where it stands, how much is done, and in what words.

import type { BoardStep, BuildView, TaskCard } from "./view.ts"

/** The task a build stands or works at, with its step. */
export function cardAt(view: BuildView, state: "building" | "stopped") {
  for (const step of view.steps) {
    const card = step.cards.find((each) => each.state === state)
    if (card !== undefined) return { step, card }
  }
  return null
}

export const doneCards = (cards: readonly TaskCard[]) =>
  cards.filter(({ state }) => state === "done").length

/** How far a build is: tasks finished, tasks in all, and steps finished. */
export function countsOf({ steps }: BuildView) {
  const cards = steps.flatMap((step) => step.cards)
  return {
    done: doneCards(cards),
    total: cards.length,
    running: cards.filter(({ state }) => state === "building").length,
    steps: steps.filter(({ status }) => status === "done").length,
  }
}

/** The earlier steps that still hold a waiting one. */
export function heldBy(step: BoardStep, steps: readonly BoardStep[]): number[] {
  if (step.status !== "wait") return []
  return step.dependsOn.filter((n) => steps.find((each) => each.n === n)?.status !== "done")
}

const counted = (n: number, one: string) => (n === 1 ? `1 ${one}` : `${n} ${one}s`)

/** How a step stands in the graph: `Building · 2 of 4`, `4 of 4 done · 11 files`, `After step 6`. */
export function standsWords({ status, cards, dependsOn, files }: BoardStep): string {
  const done = `${doneCards(cards)} of ${cards.length}`
  if (status === "done")
    return files > 0 ? `${done} done · ${counted(files, "file")}` : `${done} done`
  if (status === "run") return `Building · ${done}`
  if (status === "progress") return `${done} done`
  const after = afterWords(dependsOn)
  return after === "" ? counted(cards.length, "task") : `A${after.slice(1)}`
}

/** `after step 6`, `after steps 7, 8`; nothing for a step nothing holds. */
export const afterWords = (steps: readonly number[]): string =>
  steps.length === 0 ? "" : `after step${steps.length > 1 ? "s" : ""} ${steps.join(", ")}`
