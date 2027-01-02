// An opened run: who started it, what built, what each round of a check or review found, and how it
// ended. A card each, in the order of the factory's stages.
import { ArrowRightIcon, FlagIcon, PlayIcon } from "lucide-react"
import type { CSSProperties, ReactElement, ReactNode } from "react"
import { roundReason, sentBack } from "../../core/factory-runs/rounds.ts"
import type { FactoryRunRow, FactorySpec, StageAttemptRecord } from "../../factory-contracts.ts"
import { formatDateTimeLocal, formatDuration, humanAgentName } from "./factory-helpers.ts"
import { iconByName, surfaceIcon } from "./factory-icons.ts"
import { roleName } from "./factory-words.ts"
import { type ShownRun, shownWord } from "./run-status.ts"

const CARDS: CSSProperties = { display: "flex", gap: 12, overflowX: "auto", alignItems: "stretch" }
const CARD: CSSProperties = {
  flex: "1 1 180px",
  minWidth: 170,
  padding: "12px 14px",
  border: "1px solid var(--ql-line)",
  borderRadius: 10,
  background: "var(--ql-bg)",
}
const PASSED: CSSProperties = { color: "var(--ql-pass)" }

const STARTED_BY = {
  app: "You, in the App",
  cli: "A terminal",
  board: "The Board",
  issue: "An issue",
}

/** Who or what began the run; a trigger's key says which of its ways it was (automation-start.ts). */
function startedBy(trigger: ShownRun["trigger"]): string {
  if (trigger?.kind === "manual") return STARTED_BY[trigger.by]
  const key = trigger?.eventKey ?? "cron:"
  if (key.startsWith("asked:")) return "You, with Run now"
  return key.startsWith("cron:") ? "A schedule" : "An event"
}

function Card({
  icon: Icon,
  name,
  children,
}: {
  icon: typeof PlayIcon
  name: string
  children: ReactNode
}) {
  return (
    <div style={CARD}>
      <div className="fac-cell-inline fac-note">
        <Icon size={13} aria-hidden="true" />
        <span>{name}</span>
      </div>
      {children}
    </div>
  )
}

const nameOf = (spec: FactorySpec, id: string): string =>
  spec.blueprint.stages[id]?.displayName ?? (id === "__end__" ? "End" : roleName(id))

/** The way in words this attempt was ended with; null for a way the factory takes by itself. */
function wayOf(spec: FactorySpec, { stageId, transitionTaken }: StageAttemptRecord) {
  if (!transitionTaken) return null
  const { to, reason } = transitionTaken
  const taken = spec.blueprint.stages[stageId]?.to.find(
    (edge) => edge.choice && (edge.stage === "end" ? "__end__" : edge.stage) === to,
  )
  return taken ? { to, reason } : null
}

/** Which way was taken, and the sentence recorded for it. */
function Way({ spec, to, reason }: { spec: FactorySpec; to: string; reason: string }) {
  return (
    <div data-testid="way-taken">
      <p className="fac-cell-inline">
        <ArrowRightIcon size={13} role="img" aria-label="Way taken to" />
        <strong>{nameOf(spec, to)}</strong>
      </p>
      <p className="fac-note">{reason}</p>
    </div>
  )
}

/** One round of a stage that went back at least once: what it found, or that it passed. */
function Round({
  attempts,
  index,
  round,
  review,
}: {
  attempts: readonly StageAttemptRecord[]
  index: number
  round: number
  review: boolean
}) {
  const reason = roundReason(attempts, index)
  if (!reason) {
    const done = attempts[index]?.status === "passed"
    return (
      <p style={done ? PASSED : undefined}>
        Round {round}: {done ? (review ? "approved" : "passed") : "running"}
      </p>
    )
  }
  // "3 tests failed" is the headline by itself; a finding's sentence stands below one.
  const counted = /^\d+ tests? failed$/.test(reason.why)
  const headline = counted ? reason.why : review ? "changes needed" : "failed"
  return (
    <div>
      <p>
        <strong>
          Round {round}: {headline}
        </strong>
      </p>
      {counted ? null : <p className="fac-note">{reason.why}</p>}
      {reason.at ? <p className="fac-note">{reason.at}</p> : null}
    </div>
  )
}

function StageCard({
  spec,
  run,
  stageId,
}: {
  spec: FactorySpec
  run: FactoryRunRow
  stageId: string
}) {
  const stage = spec.blueprint.stages[stageId]
  const own = run.attempts.flatMap((attempt, index) => (attempt.stageId === stageId ? [index] : []))
  const back = own.some((index) => sentBack(run.attempts, index))
  const agent = run.attempts[own.at(-1) ?? 0]?.resolvedAgent
  const ms = own.reduce((sum, index) => sum + (run.attempts[index]?.durationMs ?? 0), 0)
  return (
    <Card
      icon={stage ? iconByName(stage.icon, surfaceIcon(stage.surface)) : FlagIcon}
      name={stage?.displayName ?? roleName(stageId)}
    >
      {back ? (
        // Every round that found something, and how the last one ended.
        own.map((index, at) =>
          at === own.length - 1 || sentBack(run.attempts, index) ? (
            <Round
              key={run.attempts[index]?.attemptId}
              attempts={run.attempts}
              index={index}
              round={at + 1}
              review={stage?.surface === "reviews"}
            />
          ) : null,
        )
      ) : (
        <>
          <p>
            <strong>{agent ? humanAgentName(agent) : "Commands"}</strong>
          </p>
          <p className="fac-note">{ms > 0 ? formatDuration(ms) : "Running"}</p>
        </>
      )}
      {own.map((index) => {
        const attempt = run.attempts[index]
        const way = attempt && wayOf(spec, attempt)
        return way ? <Way key={attempt.attemptId} spec={spec} {...way} /> : null
      })}
    </Card>
  )
}

/** The stages worth a card: the one that built, and every one that sent work back or picked a way. */
function shownStages(spec: FactorySpec, { attempts }: FactoryRunRow): string[] {
  const worth = attempts.filter(
    (attempt, index) =>
      spec.blueprint.stages[attempt.stageId]?.surface === "build" ||
      sentBack(attempts, index) ||
      wayOf(spec, attempt) !== null,
  )
  return [...new Set(worth.map((attempt) => attempt.stageId))]
}

function approval({ attempts }: FactoryRunRow): string | null {
  const gate = attempts
    .flatMap((attempt) => attempt.gates)
    .findLast((each) => each.state === "approved" && each.decidedBy !== "parameter")
  return gate?.decidedAt ? `approved by you, ${formatDateTimeLocal(gate.decidedAt)}` : null
}

export function FactoryRunsRounds({
  spec,
  run,
}: {
  spec: FactorySpec
  run: ShownRun
}): ReactElement {
  const by = startedBy(run.trigger)
  const approved = approval(run)
  return (
    <div style={CARDS} data-testid="run-rounds">
      <Card icon={PlayIcon} name="Started">
        <p>
          <strong>{by}</strong>
        </p>
        <p className="fac-note">{formatDateTimeLocal(run.createdAt)}</p>
        {run.startTaken ? <Way spec={spec} {...run.startTaken} /> : null}
      </Card>
      {shownStages(spec, run).map((stageId) => (
        <StageCard key={stageId} spec={spec} run={run} stageId={stageId} />
      ))}
      <Card icon={FlagIcon} name="Result">
        <p>
          <strong>{shownWord(run)}</strong>
        </p>
        {approved ? <p className="fac-note">{approved}</p> : null}
      </Card>
    </div>
  )
}
