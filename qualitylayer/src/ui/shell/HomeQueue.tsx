// Home's queue: each row says which task and who asks, where the task is in the three steps, and
// whose move it is. App Model: Home (attention.jsx, Queue / Row / StepStrip). The title is the row's
// button and its hit area covers the row; a control inside a row (Remind) stays reachable above it.

import {
  ChevronRightIcon,
  FactoryIcon,
  MessageSquareIcon,
  ScanEyeIcon,
  UserRoundIcon,
} from "lucide-react"
import { Fragment, type ReactNode, useId } from "react"
import { STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import type { HomeRow, RowStep, RowTone } from "../home-rows.ts"
import { Avatar } from "../kit/Avatar.tsx"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import { type Who, WhoMark } from "../kit/WhoMark.tsx"
import { stepLabel } from "../model.ts"
import { Hint } from "../sidebar/Hint.tsx"
import { ProjectOrigin, useProjectFacts } from "../sidebar/look-context.tsx"
import { StepMark } from "../sidebar/StepMark.tsx"
import "./queue.css"

/** The words a step's bar says for its tone, for a reader who cannot see its colour. */
const TONE_WORD: Record<RowTone, string> = {
  you: "needs you",
  work: "agent working",
  quiet: "quiet",
  stop: "stopped",
  wait: "waiting",
  done: "done",
}

const MARK: Record<RowTone, Who> = {
  you: "you",
  work: "agent",
  quiet: "quiet",
  stop: "stop",
  wait: "todo",
  done: "done",
}

/** Where the task is: one ring that fills a quarter per step, in its step's colour, and the step's name. */
export function StepStrip({
  step,
  tone,
  stageLabel,
}: {
  step: RowStep
  tone: RowTone
  stageLabel?: string
}) {
  if (step === "artifact" || step === "chat" || step === "review")
    return (
      <span className="hf-step">
        <span className="hf-step-h">
          {step === "review" ? <ScanEyeIcon className="hf-step-icon" aria-hidden="true" /> : null}
          <b>{{ chat: "Chat", review: "Review", artifact: "Artifact" }[step]}</b>
        </span>
      </span>
    )
  const label = stageLabel || stepLabel(step)
  return (
    <span className="hf-step">
      <span className="hf-step-h" role="img" aria-label={`${label}, ${TONE_WORD[tone]}`}>
        <StepMark step={step} tone={tone} />
        <b aria-hidden="true">{label}</b>
      </span>
    </span>
  )
}

/** A line of facts joined by " · ": a short fact stays whole, a long line breaks between facts and not inside one. */
function Facts({ text }: { text: string }) {
  return text.split(" · ").map((part, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts are a fixed split of one string and never reorder
    <Fragment key={i}>
      {i > 0 ? " · " : ""}
      <span className={part.length <= 26 ? "hf-nw" : undefined}>{part}</span>
    </Fragment>
  ))
}

/** The words behind a small mark: an ask that holds the approval, or only gives an opinion. */
const HOLD: Record<NonNullable<HomeRow["hold"]>, string> = {
  holds: "Holds the approval",
  opinion: "Opinion only · doesn't hold the task",
}

/** One row of a queue; `extra` is a control that belongs to the row and keeps its own click. */
export function QueueRow({
  row,
  onOpen,
  extra,
}: {
  row: HomeRow
  onOpen: () => void
  extra?: ReactNode
}) {
  const id = useId()
  const project = useProjectFacts(row.origin ?? { project: "", projectName: "" })
  const noted = row.note !== undefined || row.late === true
  const described = [`${id}-w`, noted ? `${id}-n` : null, row.hold ? `${id}-k` : null]
  return (
    <li className="hf-task" data-testid={row.testId} data-task-id={row.taskId} data-tone={row.tone}>
      <div className="hf-row">
        <div className="hf-who">
          {/* The name is the title and the move: "Provision users… Answer Anna". The rest describes it. */}
          <button
            type="button"
            id={`${id}-t`}
            className="hf-title"
            aria-labelledby={`${id}-t ${id}-m`}
            aria-describedby={described.filter(Boolean).join(" ")}
            onClick={onOpen}
          >
            {row.title}
          </button>
          <span className="hf-meta">
            {row.origin !== undefined ? <ProjectOrigin project={project} /> : null}
            {row.person !== undefined && row.asker !== undefined ? (
              <span className="hf-owner">
                <Avatar name={row.person.name || row.person.email} small />
                {row.asker}
              </span>
            ) : null}
            {row.agent !== undefined ? (
              <span className="hf-agent">
                <AgentMark agent={row.agent.id} size={12} />
                {row.agent.name}
              </span>
            ) : null}
            {row.factory !== undefined && row.factory.id !== STANDARD_FACTORY_ID ? (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-line bg-sunken px-1.5 text-[11px] text-muted-foreground"
                title={`Factory: ${row.factory.name}`}
                data-testid="home-row-factory"
              >
                <FactoryIcon className="size-2.5 shrink-0" aria-hidden="true" />
                {row.factory.name}
              </span>
            ) : null}
          </span>
          {row.quote ? <q className="hf-quote">{row.quote}</q> : null}
        </div>
        <div className="hf-where" id={`${id}-w`}>
          <StepStrip step={row.step} tone={row.tone} stageLabel={row.stageLabel} />
          <span className="hf-work">
            <Facts text={row.work} />
          </span>
        </div>
        <div className="hf-move">
          <span className="hf-chips">
            {/* A chip with a tooltip rides above the row's hit area, so a click on it still opens the row. */}
            {row.tip ? (
              <Hint label={row.tip} side="top">
                {/* Out of the tab order and the reading order: the row's own title button is the keyboard route and already names this move. */}
                <button
                  type="button"
                  className="hf-chip text-left"
                  id={`${id}-m`}
                  data-tone={row.tone}
                  data-tip="true"
                  tabIndex={-1}
                  aria-hidden="true"
                  onClick={onOpen}
                >
                  <WhoMark who={MARK[row.tone]} running={row.running === true} />
                  {row.move}
                </button>
              </Hint>
            ) : (
              <span className="hf-chip" id={`${id}-m`} data-tone={row.tone}>
                <WhoMark who={MARK[row.tone]} running={row.running === true} />
                {row.move}
              </span>
            )}
            {row.hold ? (
              <Hint label={HOLD[row.hold]} side="top">
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard users use the title button */}
                <span
                  className="hf-hold"
                  role="img"
                  aria-label={HOLD[row.hold]}
                  data-hold={row.hold}
                  onClick={onOpen}
                >
                  {row.hold === "holds" ? (
                    <UserRoundIcon size={13} aria-hidden="true" />
                  ) : (
                    <MessageSquareIcon size={13} aria-hidden="true" />
                  )}
                </span>
              </Hint>
            ) : null}
            {row.hold ? (
              <span id={`${id}-k`} hidden>
                {HOLD[row.hold]}
              </span>
            ) : null}
          </span>
          {noted ? (
            <span className="hf-note" id={`${id}-n`}>
              {row.note}
              {row.late ? <span className="hf-late"> · late</span> : null}
            </span>
          ) : null}
          {extra}
        </div>
        <ChevronRightIcon className="hf-chev" size={14} aria-hidden="true" />
      </div>
    </li>
  )
}

/** A queue shows its first rows; each press of "Show more" reveals this many (DESIGN: Large data). */
export const SHOW_FIRST = 10
export const SHOW_MORE = 25

/** The rows of one queue, a first page of them; the rest wait behind one "Show N more" button. */
export function Queue({
  children,
  total,
  shown,
  onMore,
}: {
  children: ReactNode
  total: number
  shown: number
  onMore: () => void
}) {
  const left = total - shown
  return (
    <div className="hf-queue">
      <ul className="hf-rows">{children}</ul>
      {left > 0 ? (
        <button type="button" className="hf-more" onClick={onMore}>
          Show {Math.min(left, SHOW_MORE)} more
          {left > SHOW_MORE ? ` of ${left}` : ""}
        </button>
      ) : null}
    </div>
  )
}
