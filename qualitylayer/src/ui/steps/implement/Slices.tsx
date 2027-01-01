// The slices the agent cut the plan into, each open down to its tasks, as its own checklist in
// 02-implement.md has them. What goes on now stands at the first task still open. It stays after the build.

import { CheckIcon, ChevronRightIcon } from "lucide-react"
import { type ReactNode, useState } from "react"
import type { Slice, SliceTask } from "../../../core/docs/slices.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"

/** From so many tasks on, a finished slice is folded until somebody opens it. */
const LONG = 20
/** So many tasks have a mark each in their slice's row; more are counted. */
const MARKS = 10

const doneIn = ({ tasks }: Slice): number => tasks.filter(({ done }) => done).length
const isDone = (slice: Slice): boolean => doneIn(slice) === slice.tasks.length

/** The first task nobody ticked yet; undefined once all are. */
export const openTask = (slices: readonly Slice[]): SliceTask | undefined =>
  slices.flatMap(({ tasks }) => tasks).find(({ done }) => !done)

function Progress({ slice, current }: { slice: Slice; current: SliceTask | undefined }) {
  const { tasks } = slice
  const words = `${doneIn(slice)} of ${tasks.length}`
  if (tasks.length > MARKS) return <span className="bs-count">{words}</span>
  return (
    <span
      className="bs-marks"
      role="img"
      aria-label={`${words} tasks done`}
      title={`${words} tasks done`}
    >
      {tasks.map((task, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a task has its place and nothing else
        <i key={at} data-state={task.done ? "done" : task === current ? "now" : "next"} />
      ))}
    </span>
  )
}

function Task({ task, now }: { task: SliceTask; now: ReactNode }) {
  if (now) return <li className="bs-task bs-now">{now}</li>
  return (
    <li className="bs-task" data-state={task.done ? "done" : "next"}>
      <i className="bs-tick" aria-hidden="true">
        {task.done ? <CheckIcon size={9} strokeWidth={3} /> : null}
      </i>
      <span>
        <InlineMarkdown text={task.title} />
        <span className="sr-only">, {task.done ? "done" : "to come"}</span>
      </span>
    </li>
  )
}

type SliceRowProps = {
  slice: Slice
  /** The first open task of the whole build, and what stands in its place. */
  at: SliceTask | undefined
  now: ReactNode
  working: boolean
  open: boolean
  onToggle: () => void
}

function stateOf({ slice, at, working }: Pick<SliceRowProps, "slice" | "at" | "working">) {
  if (isDone(slice)) return "done"
  return working && at !== undefined && slice.tasks.includes(at) ? "now" : "next"
}

function SliceRow({ slice, at, now, working, open, onToggle }: SliceRowProps) {
  const { n, title, tasks } = slice
  const done = isDone(slice)
  return (
    <li className="bs-slice" data-state={stateOf({ slice, at, working })} data-testid="slice">
      <button type="button" className="bs-head" aria-expanded={open} onClick={onToggle}>
        <span className="bs-no">
          {done ? <CheckIcon size={14} strokeWidth={2.5} aria-hidden="true" /> : n}
        </span>
        <span className="bs-title">
          <InlineMarkdown text={title || "The build"} />
          {done ? <span className="sr-only">, done</span> : null}
        </span>
        <Progress slice={slice} current={working ? at : undefined} />
        <ChevronRightIcon className="bs-chev" size={14} aria-hidden="true" />
      </button>
      {open ? (
        <ul className="bs-tasks">
          {tasks.map((task, place) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a task has its place and nothing else
            <Task key={place} task={task} now={task === at ? now : null} />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

export function Slices({
  slices,
  working,
  now,
}: {
  slices: readonly Slice[]
  /** An agent is at the first open task. */
  working: boolean
  /** What stands in the place of that task: the agent and what it does, or why it stands still. */
  now: ReactNode
}) {
  const [touched, setTouched] = useState<Readonly<Record<string, boolean>>>({})
  const at = openTask(slices)
  const finished = slices.filter(isDone).length
  const long = slices.reduce((sum, { tasks }) => sum + tasks.length, 0) > LONG
  return (
    <section className="bs" aria-labelledby="build-slices">
      <h2 id="build-slices" className="bs-h">
        Slices
        <span className="bd-n">
          {finished > 0 ? `${finished} of ${slices.length} done` : slices.length}
        </span>
      </h2>
      <ol className="bs-list">
        {slices.map((slice, index) => {
          const key = `${index}:${slice.title}`
          const open = touched[key] ?? !(long && isDone(slice))
          return (
            <SliceRow
              key={key}
              slice={slice}
              at={at}
              now={now}
              working={working}
              open={open}
              onToggle={() => setTouched((old) => ({ ...old, [key]: !open }))}
            />
          )
        })}
      </ol>
    </section>
  )
}
