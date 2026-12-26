import type { MemoryApi, MemoryStepLesson } from "../../memory-contracts.ts"
import { useQuery } from "../hooks.ts"
import { StepMemorySection } from "./MemoryStepSection.tsx"
import { collectMemoryBuckets } from "./memory-buckets.ts"

const plural = (count: number, noun: string) =>
  `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`
const distinct = (lists: MemoryStepLesson[][]) =>
  new Set(lists.flatMap((list) => list.map((lesson) => lesson.id))).size

/**
 * The task's Memory record: the lessons each step used and saved, by title. A title opens that
 * lesson in Settings → Memory (the Markdown reader strips internal links, so this is not Markdown).
 */
export function MemoryRecord({
  api,
  project,
  task,
  version,
  onOpenLesson,
}: {
  api: MemoryApi | undefined
  project: string
  task: string
  version?: number
  onOpenLesson: (project: string, lesson: string) => void
}) {
  const activity = useQuery(
    () =>
      api?.activity
        ? api.activity(project, task)
        : Promise.reject(new Error("Memory is unavailable in this App connection.")),
    [api, project, task, version],
  )
  if (activity.error)
    return (
      <p role="alert" className="m-5">
        {activity.error.message}{" "}
        <button type="button" className="q-link" onClick={activity.reload}>
          Try again
        </button>
      </p>
    )
  if (activity.data === null) return <p className="m-5">Reading the record…</p>
  const { data } = activity
  const steps = collectMemoryBuckets(data)
  const kept = (list: "revised" | "retired" | "confirmed") =>
    steps.reduce((n, step) => n + (step[list]?.length ?? 0), 0)
  const keptCounts = (
    [
      ["revised", "revised"],
      ["retired", "retired"],
      ["confirmed", "still holds"],
    ] as const
  )
    .filter(([list]) => kept(list) > 0)
    .map(([list, words]) => ` · ${kept(list)} ${words}`)
    .join("")
  return (
    <div className="mx-auto max-w-[680px] px-5 py-6" data-testid="memory-record">
      <h2 className="text-[19px] font-semibold">Memory</h2>
      {steps.length ? (
        <p className="mt-1 text-[color:var(--ql-text-dim)]">
          {plural(distinct(steps.map((step) => step.used)), "lesson")} used ·{" "}
          {distinct(steps.map((step) => step.saved))} saved{keptCounts}
        </p>
      ) : data.reads + data.saves > 0 ? (
        <p className="mt-1 text-[color:var(--ql-text-dim)]">
          {plural(data.reads, "lesson")} read · {data.saves} saved. This record predates lesson
          names.
        </p>
      ) : (
        <p className="mt-1 text-[color:var(--ql-text-dim)]">No lessons used yet.</p>
      )}
      {steps.map((step) => (
        <StepMemorySection
          key={step.key}
          step={step}
          project={project}
          onOpenLesson={onOpenLesson}
        />
      ))}
      {data.issue ? <p className="ir-doc-note mt-5">{data.issue}</p> : null}
      <p className="ir-doc-note mt-6">
        Project lessons are historical evidence. Required instructions and the approved plan remain
        authoritative.
      </p>
    </div>
  )
}
