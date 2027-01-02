// The slices the agent cut the plan into, as its own checklist in 02-implement.md has them. The one at work
// is open, with what goes on now at the first task still open; the others are a line each, until somebody
// opens them. They stay after the build.

import { CheckIcon, ChevronRightIcon, FileDiffIcon } from "lucide-react"
import { type ReactNode, useState } from "react"
import type { Slice, SliceTask } from "../../../core/docs/slices.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { listedFiles } from "../../review-workspace/code-change.ts"
import { openReviewWorkspace } from "../../review-workspace/open.ts"
import { useTaskCode } from "../../review-workspace/useTaskCode.ts"
import { spanWords } from "../progress/items.ts"
import { Clamped } from "./Clamped.tsx"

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
      <Clamped>
        <InlineMarkdown text={task.title} />
        <span className="sr-only">, {task.done ? "done" : "to come"}</span>
      </Clamped>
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
  /** The files it changed that Code lists. */
  files: readonly string[]
  onFiles: (files: readonly string[]) => void
}

const counted = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`

/** A finished slice says what it took, the one at work how far it is, a coming one how much it holds. */
function Meta({
  slice,
  at,
  working,
  files,
  onFiles,
}: Pick<SliceRowProps, "slice" | "at" | "working" | "files" | "onFiles">) {
  const done = doneIn(slice)
  if (done === slice.tasks.length)
    return (
      <>
        {files.length > 0 ? (
          <button
            type="button"
            className="bs-files"
            title="Show these files in Code"
            onClick={() => onFiles(files)}
          >
            <FileDiffIcon size={14} aria-hidden="true" />
            {counted(files.length, "file")}
          </button>
        ) : null}
        {slice.ms === undefined ? null : <span className="bs-time">{spanWords(slice.ms)}</span>}
      </>
    )
  if (done > 0 || (at !== undefined && slice.tasks.includes(at)))
    return <Progress slice={slice} current={working ? at : undefined} />
  return <span className="bs-count">{counted(slice.tasks.length, "task")}</span>
}

function stateOf({ slice, at, working }: Pick<SliceRowProps, "slice" | "at" | "working">) {
  if (isDone(slice)) return "done"
  return working && at !== undefined && slice.tasks.includes(at) ? "now" : "next"
}

function SliceRow({ now, open, onToggle, ...row }: SliceRowProps) {
  const { slice, at } = row
  const done = isDone(slice)
  return (
    <li className="bs-slice" data-state={stateOf(row)} data-testid="slice">
      <div className="bs-head">
        <button type="button" className="bs-open" aria-expanded={open} onClick={onToggle}>
          <span className="bs-no">
            {done ? <CheckIcon size={14} strokeWidth={2.5} aria-hidden="true" /> : slice.n}
          </span>
          <span className="bs-title">
            <InlineMarkdown text={slice.title || "The build"} />
            {done ? <span className="sr-only">, done</span> : null}
          </span>
        </button>
        <Meta {...row} />
        <ChevronRightIcon className="bs-chev" size={14} aria-hidden="true" />
      </div>
      {open ? (
        <ul className="bs-tasks">
          {slice.tasks.map((task, place) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a task has its place and nothing else
            <Task key={place} task={task} now={task === at ? now : null} />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

export function Slices({
  taskId,
  slices,
  working,
  now,
}: {
  taskId: string
  slices: readonly Slice[]
  /** An agent is at the first open task. */
  working: boolean
  /** What stands in the place of that task: the agent and what it does, or why it stands still. */
  now: ReactNode
}) {
  const [touched, setTouched] = useState<Readonly<Record<string, boolean>>>({})
  const at = openTask(slices)
  const finished = slices.filter(isDone).length
  const change = useTaskCode(taskId)?.change
  const inCode = new Set(change ? listedFiles(change).map(({ path }) => path) : [])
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
          const open =
            touched[key] ?? (now !== null && at !== undefined && slice.tasks.includes(at))
          return (
            <SliceRow
              key={key}
              slice={slice}
              at={at}
              now={now}
              working={working}
              open={open}
              onToggle={() => setTouched((old) => ({ ...old, [key]: !open }))}
              files={slice.files?.filter((path) => inCode.has(path)) ?? []}
              onFiles={(files) =>
                openReviewWorkspace(taskId, { file: null, among: { title: slice.title, files } })
              }
            />
          )
        })}
      </ol>
    </section>
  )
}
