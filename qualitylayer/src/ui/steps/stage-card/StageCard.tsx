// The one card of a factory's own stage without a drawn page, in every state, in the look of the list of
// checks: on top what counts now (the decision, the result), below it the rows of
// what the factory says about the stage.

import type { ReactNode } from "react"
import { agentName } from "../../../core/live/liveness.ts"
import type { StageAttemptRecord } from "../../../factory-contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { iconByName, surfaceIcon } from "../../factory/factory-icons.ts"
import { AgentMark } from "../../kit/marks/AgentMark.tsx"
import { WhoMark } from "../../kit/WhoMark.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { isOpen, wasSkipped } from "../factory/stage-words.ts"
import { spanWords } from "../progress/items.ts"
import { type FactoryPlace, type StagePlace, stageAgent } from "../progress/place.ts"
import type { StageView } from "../stage-view.ts"
import { StagesBefore } from "./StagesBefore.tsx"
import { type StageFact, stageFacts } from "./stage-facts.ts"
import type { StageText } from "./stage-text.ts"

/** What a stage that is over says when it left no text. */
function withoutText({ status, error, reason }: StageAttemptRecord): string {
  if (error) return error
  if (wasSkipped({ status })) return reason || "This change did not need it."
  if (status === "cancelled") return "It was stopped before it was done."
  return "This step left no text."
}

/** Who worked on the result, and for how long; a stage with an approval also waited for the person. */
function WorkedBy({ place, agent }: { place: FactoryPlace; agent: string | null }) {
  const { startedAt = 0, endedAt, gates = [] } = place.attempt ?? {}
  if (agent === null) return null
  return (
    <span className="sc-by" data-testid="stage-card-by">
      <AgentMark agent={agent} size={14} />
      {[agentName(agent), endedAt && gates.length === 0 ? spanWords(endedAt - startedAt) : ""]
        .filter(Boolean)
        .join(" · ")}
    </span>
  )
}

function FactRow({ fact: { icon: Icon, label, words, agent, end } }: { fact: StageFact }) {
  return (
    <div className="sl-item sl-row">
      <dt>
        <span className="sl-no">
          <Icon className="size-3.5" aria-hidden="true" />
        </span>
        {label}
      </dt>
      <dd>
        {agent ? <AgentMark agent={agent} size={14} /> : null}
        <InlineMarkdown text={words} />
      </dd>
      {end ? <dd className="sl-end">{end}</dd> : null}
    </div>
  )
}

/** The text of a stage that is over, or that there is none. */
function Result({ attempt, children }: { attempt: StageAttemptRecord; children: ReactNode }) {
  return children ? (
    <div className="sc-top sc-text">{children}</div>
  ) : (
    <p className="sc-top sc-none" data-testid="stage-card-none">
      {withoutText(attempt)}
    </p>
  )
}

export function StageCard({
  task,
  view,
  place,
  kind,
  onOpenStage,
  below,
  children,
}: {
  task: TaskDetail
  view: StagePlace & Partial<Pick<StageView, "hold">>
  place: FactoryPlace
  /** What the stage's text is (`stage-text.ts`). */
  kind?: StageText["kind"] | undefined
  /** Opens another step of the task. */
  onOpenStage?: ((stageId: string) => void) | undefined
  /** What belongs to the result and has a drawing of its own: a component's panels, the proof. */
  below?: ReactNode
  /** That text, drawn by the reader; nothing while there is none. */
  children?: ReactNode
}) {
  const { attempt, stage } = place
  const { hold } = view
  const over = attempt !== undefined && !isOpen(attempt)
  const skipped = over && wasSkipped(attempt)
  const title = over && !skipped ? "Result" : "This step"
  const agent = stageAgent(task, place)
  const Icon = iconByName(stage.icon, surfaceIcon("stage"))
  const state = !over ? "ahead" : hold ? "waits" : "over"
  const card = (
    <section className="bd-part" aria-label={title} data-testid="stage-card">
      <h2 className="sl-h">
        <Icon className="size-4" aria-hidden="true" />
        <span>{title}</span>
        {over && !skipped ? <WorkedBy place={place} agent={agent} /> : null}
      </h2>
      <div className="sl sc" data-kind={kind}>
        {hold?.def ? (
          <p className="sc-top sc-ask" data-testid="stage-card-ask">
            <WhoMark who="you" label="You decide" />
            <InlineMarkdown text={hold.def.prompt} />
          </p>
        ) : null}
        {over ? <Result attempt={attempt}>{children}</Result> : null}
        <dl>
          {stageFacts(place, state, over && Boolean(children), agent).map((fact) => (
            <FactRow key={fact.key} fact={fact} />
          ))}
        </dl>
      </div>
    </section>
  )
  return (
    <>
      {card}
      {below ? <div className="stop-document sc-below">{below}</div> : null}
      {state === "waits" ? <StagesBefore task={task} place={place} onOpen={onOpenStage} /> : null}
    </>
  )
}
