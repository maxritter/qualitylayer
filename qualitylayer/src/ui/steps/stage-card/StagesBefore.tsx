// The steps that led to this one, each with the one line of what came out of it: where a stage waits for the
// person, and what an agent at work goes on from. A click opens the step.

import { ChevronRightIcon, HistoryIcon } from "lucide-react"
import type { FactoryStageDef, StageAttemptRecord } from "../../../factory-contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { iconByName, surfaceIcon } from "../../factory/factory-icons.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import type { FactoryPlace } from "../progress/place.ts"
import { recordsOf } from "../progress/record-items.ts"
import { stageText } from "./stage-text.ts"

type Done = { stage: FactoryStageDef; attempt: StageAttemptRecord }

/** The last round of each step that stands before this one, in the order they ended. */
function doneBefore({ run, stage, attempt }: FactoryPlace): Done[] {
  const { stages, stageOrder } = run.pinnedSpec.blueprint
  // Sent back, the steps after this one are still to come, whatever they said the last time.
  const before = new Set(stageOrder.slice(0, stageOrder.indexOf(stage.id)))
  const until = attempt === undefined ? -1 : run.attempts.indexOf(attempt)
  const last = new Map<string, StageAttemptRecord>()
  for (const each of run.attempts.slice(0, Math.max(until, 0))) {
    last.delete(each.stageId)
    if (each.status === "passed" || each.status === "incomplete") last.set(each.stageId, each)
  }
  return [...last].flatMap(([id, each]) => {
    const def = before.has(id) ? stages[id] : undefined
    return def ? [{ stage: def, attempt: each }] : []
  })
}

/** What a build made, by its slices. */
const builtWords = (task: TaskDetail): string =>
  (task.pages?.find(({ step }) => step === "implement")?.slices ?? [])
    .map(({ title }) => title)
    .filter(Boolean)
    .join(" · ")

/** `passed`, `2 of 3 checks passed, 1 not run`, the slices it built, or the sentence its text begins with. */
function resultWords(task: TaskDetail, { stage, attempt }: Done): string {
  if (stage.surface === "build") return builtWords(task)
  const reviews = stage.surface === "reviews"
  if (reviews || stage.surface === "checks") {
    const needed = recordsOf(attempt).filter(
      ({ point, outcome }) => (point === "review") === reviews && outcome !== "not-needed",
    )
    const passed = needed.filter(({ outcome }) => outcome === "passed").length
    const notRun = needed.filter(({ outcome }) => outcome === "unavailable").length
    if (needed.length === 0) return ""
    if (passed === needed.length) return "passed"
    const words = `${passed} of ${needed.length} ${reviews ? "reviews" : "checks"} passed`
    return notRun === 0 ? words : `${words}, ${notRun} not run`
  }
  const said = stageText(attempt.output ?? "")?.gist ?? ""
  // A file goes by its name here.
  return said.replace(/[\w./-]+/g, (path) => {
    const folder = path.lastIndexOf("/")
    return folder > 0 && path.lastIndexOf(".") > folder ? path.slice(folder + 1) : path
  })
}

export function StagesBefore({
  task,
  place,
  last = 8,
  told = false,
  onOpen,
}: {
  task: TaskDetail
  place: FactoryPlace
  /** So many of them, the newest. */
  last?: number
  /** Only what the factory's own stages wrote: the checks before it stand on this page themselves. */
  told?: boolean
  onOpen?: ((stageId: string) => void) | undefined
}) {
  // The steps' names stand in the row above: one without a line of its own says nothing here.
  const done = doneBefore(place)
    .map((each) => ({ ...each, words: resultWords(task, each) }))
    .filter(({ words, stage }) => words !== "" && (!told || stage.surface === "stage"))
    .slice(-last)
  if (done.length === 0) return null
  return (
    <section className="bd-part" aria-label="Before this" data-testid="stages-before">
      <h2 className="sl-h">
        <HistoryIcon className="size-4" aria-hidden="true" />
        <span>Before this</span>
      </h2>
      <ol className="sl">
        {done.map(({ stage, words }) => {
          const { id, displayName, icon, surface } = stage
          const Icon = iconByName(icon, surfaceIcon(surface))
          return (
            <li key={id} className="sl-item" data-state="done">
              <div className="sl-row">
                <button type="button" className="sl-head" onClick={() => onOpen?.(id)}>
                  <span className="sl-no">
                    <Icon className="size-3.5" aria-hidden="true" />
                  </span>
                  <span className="sl-title">{displayName}</span>
                  <span className="sl-end">
                    <InlineMarkdown text={words} />
                  </span>
                </button>
                <span className="sl-chev" aria-hidden="true">
                  <ChevronRightIcon className="size-4" />
                </span>
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
