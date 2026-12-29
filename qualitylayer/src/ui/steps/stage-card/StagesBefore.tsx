// What the person approves where a stage waits for them: the steps that led to it, each with the one line of
// what came out of it. A click opens the step.

import { ChevronRightIcon, HistoryIcon } from "lucide-react"
import type { FactoryStageDef, StageAttemptRecord } from "../../../factory-contracts.ts"
import { iconByName, surfaceIcon } from "../../factory/factory-icons.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { decisionWords, settledGates } from "../factory/stage-words.ts"
import type { FactoryPlace } from "../progress/place.ts"
import { recordsOf } from "../progress/record-items.ts"
import { stageText } from "./stage-text.ts"

const ROWS = 8

type Done = { stage: FactoryStageDef; attempt: StageAttemptRecord }

/** The last round of each step that is done before this one, in the order they ended. */
function doneBefore({ run, stage, attempt }: FactoryPlace): Done[] {
  const { stages } = run.pinnedSpec.blueprint
  const until = attempt === undefined ? -1 : run.attempts.indexOf(attempt)
  const last = new Map<string, StageAttemptRecord>()
  for (const each of run.attempts.slice(0, Math.max(until, 0))) {
    last.delete(each.stageId)
    if (each.status === "passed" || each.status === "incomplete") last.set(each.stageId, each)
  }
  last.delete(stage.id)
  return [...last].flatMap(([id, each]) => {
    const def = Object.hasOwn(stages, id) ? stages[id] : undefined
    return def ? [{ stage: def, attempt: each }] : []
  })
}

/** `3 of 3 checks`, `2 of 2 reviews`, or the line its text begins with. */
function resultWords({ stage, attempt }: Done): string {
  const reviews = stage.surface === "reviews"
  if (reviews || stage.surface === "checks") {
    const needed = recordsOf(attempt).filter(
      ({ point, outcome }) => (point === "review") === reviews && outcome !== "not-needed",
    )
    const passed = needed.filter(({ outcome }) => outcome === "passed").length
    return needed.length === 0
      ? ""
      : `${passed} of ${needed.length} ${reviews ? "reviews" : "checks"}`
  }
  const decided = settledGates(attempt).map(decisionWords).at(-1)
  return stageText(attempt.output ?? "")?.gist || decided || ""
}

export function StagesBefore({
  place,
  onOpen,
}: {
  place: FactoryPlace
  onOpen?: ((stageId: string) => void) | undefined
}) {
  const done = doneBefore(place).slice(-ROWS)
  if (done.length === 0) return null
  return (
    <section className="bd-part" aria-label="Before this" data-testid="stages-before">
      <h2 className="sl-h">
        <HistoryIcon className="size-4" aria-hidden="true" />
        <span>Before this</span>
      </h2>
      <ol className="sl">
        {done.map((each) => {
          const { id, displayName, icon, surface } = each.stage
          const Icon = iconByName(icon, surfaceIcon(surface))
          const words = resultWords(each)
          return (
            <li key={id} className="sl-item" data-state="done">
              <div className="sl-row">
                <button type="button" className="sl-head" onClick={() => onOpen?.(id)}>
                  <span className="sl-no">
                    <Icon className="size-3.5" aria-hidden="true" />
                  </span>
                  <span className="sl-title">{displayName}</span>
                  {words === "" ? null : (
                    <span className="sl-end">
                      <InlineMarkdown text={words} />
                    </span>
                  )}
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
