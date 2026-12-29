// The lists of the task of `?scale=large` that grow in place (scale-demo-task.ts): its questions, its agent's own task
// list and the results with their proof.

import type { TaskDetail } from "../api.ts"
import { todoOf } from "./live-rows.ts"
import { LARGE } from "./scale-counts.ts"
import { times } from "./scale-demo-change.ts"
import { vary } from "./scale-markdown.ts"
import { demoFacts } from "./stops.ts"

export const grown = <T>(list: T[], target: number, make: (source: T, k: number) => T): T[] =>
  list.length === 0 || list.length >= target
    ? list
    : [
        ...list,
        ...times(target - list.length, (at) =>
          make(list[at % list.length] as T, list.length + at + 1),
        ),
      ]

export function growBatch(task: TaskDetail): void {
  const strip = task.batch
  if (strip == null || strip.members.length >= LARGE.questions) return
  const more = times(LARGE.questions - strip.members.length, (at) => {
    const source = strip.members[at % strip.members.length] as (typeof strip.members)[number]
    const n = strip.members.length + at + 1
    const { answer: _answer, ...open } = source
    return {
      ...structuredClone(open),
      id: `${source.id}-${n}`,
      number: n,
      text: vary(source.text, n),
    }
  })
  task.batch = { ...strip, members: [...strip.members, ...more] }
}

/** The build under way keeps a list of about thirty items, half of them done. */
export function growTodo(task: TaskDetail): void {
  const signals = task.live?.signals
  if (!signals?.todo) return
  const texts = grown(
    signals.todo.items.map(({ text }) => text),
    LARGE.todo,
    vary,
  )
  signals.todo = todoOf(texts, LARGE.todo / 2, Date.now())
}

export function growResults(task: TaskDetail): void {
  const result = task.stops?.verify
  if (!result?.facts) return
  const proof = grown(result.proof, LARGE.doneMeans, (row, k) => ({
    ...structuredClone(row),
    point: k,
    title: vary(row.title, k),
  }))
  const { points: _points, words: _words, ...facts } = result.facts
  task.stops = { ...task.stops, verify: { ...result, proof, facts: demoFacts(proof, facts) } }
}
