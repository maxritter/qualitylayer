// One stage on the task's track: its mark, its name, and what waits there for the person.

import { ScanEyeIcon, UserRoundIcon } from "lucide-react"
import type { StageTab } from "../model.ts"
import { StepRing } from "../sidebar/StepMark.tsx"
import { APPROVES, ApprovesIcon } from "./approves.tsx"

const TONE_WHO: Record<string, string> = {
  you: "you",
  live: "agent",
  done: "done",
  bad: "stop",
}

const TONE_FILL: Record<string, number> = {
  done: 1,
  todo: 0,
}

/** A stage's own ring: empty before it is reached, half filled while it runs, checked once done. */
export function StageMark({ tab, size }: { tab: StageTab; size: number }) {
  return (
    <span
      className="ir-step-symbol"
      aria-hidden="true"
      data-step={tab.step}
      data-who={TONE_WHO[tab.tone] ?? "todo"}
    >
      {tab.review ? (
        <ScanEyeIcon size={size} />
      ) : (
        <StepRing fill={TONE_FILL[tab.tone] ?? 0.5} size={size} />
      )}
    </span>
  )
}

/** A long stage name keeps this many characters before the row scrolls. */
const NAME_FLOOR = 9

/** The least a stage takes in its own row: a short name whole, else its marks and the name's start. */
function stripFloor({ label, round = 1, hasHumanGate }: StageTab): string {
  if (label.length <= NAME_FLOOR) return "max-content"
  const marks = 42 + (round > 1 ? 24 : 0) + (hasHumanGate ? 16 : 0)
  return `calc(${NAME_FLOOR}ch + ${marks}px)`
}

/** What a screen reader hears for the whole button; it replaces what the button holds. */
const spokenName = ({ label, round = 1, skipped, state, hasHumanGate }: StageTab): string =>
  [
    label,
    round > 1 && `round ${round}`,
    skipped ? "skipped" : state,
    hasHumanGate && "human approval gate",
  ]
    .filter(Boolean)
    .join(", ")

/** Shortened on its row, a stage's name is read here; its own title is its description. */
const stageTitle = ({ label, title, state }: StageTab): string =>
  [...new Set([label, title, state])].filter(Boolean).join(" · ")

const GateMark = () => (
  <span className="ir-stage-gate-mark" title="Human approval gate" aria-hidden="true">
    <UserRoundIcon size={11} />
  </span>
)

export function StepTabButton({
  tab,
  current,
  approves,
  look,
  onOpen,
}: {
  tab: StageTab
  current: boolean
  approves: boolean
  look: "header" | "strip"
  onOpen: (key: string) => void
}) {
  const note = tab.note !== undefined ? <small className="ir-step-note">{tab.note}</small> : null
  const isCustomStrip = look === "strip" && tab.stageId !== undefined
  // The spoken name replaces the person's mark too, so the mark is said here.
  const marked = !isCustomStrip && approves && tab.approves !== false && tab.step in APPROVES
  return (
    <button
      type="button"
      className="q-tab"
      aria-description={
        marked ? ["You approve here", tab.title].filter(Boolean).join(". ") : undefined
      }
      data-tone={tab.tone}
      data-step={tab.step}
      data-stage={tab.stageId}
      data-executing={tab.executing ? "true" : undefined}
      data-skipped={tab.skipped ? "true" : undefined}
      data-gate={tab.hasHumanGate ? "true" : undefined}
      aria-current={current ? "step" : undefined}
      aria-label={spokenName(tab)}
      title={isCustomStrip ? stageTitle(tab) : tab.title}
      style={isCustomStrip ? { minWidth: stripFloor(tab) } : undefined}
      onClick={() => onOpen(tab.key)}
    >
      <StageMark tab={tab} size={look === "header" ? 14 : 16} />
      <span className="ir-track-label">
        <span className="ir-track-name">{tab.label}</span>
        {tab.round !== undefined && tab.round > 1 ? (
          <small className="ir-stage-round">R{tab.round}</small>
        ) : null}
        {note}
      </span>
      {isCustomStrip && tab.hasHumanGate ? <GateMark /> : null}
      {marked ? <ApprovesIcon step={tab.step} /> : null}
    </button>
  )
}
