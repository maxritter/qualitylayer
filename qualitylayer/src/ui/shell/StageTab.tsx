// One step of a task by its name: its ring, the round it is in, and in its tooltip where it stands.

import { ScanEyeIcon } from "lucide-react"
import type { StageTab as Step } from "../model.ts"
import { StepRing } from "../sidebar/StepMark.tsx"

const TONE_WHO: Record<string, string> = { you: "you", live: "agent", done: "done", bad: "stop" }
const TONE_FILL: Record<string, number> = { done: 1, todo: 0 }

/** A step's ring: empty before it is reached, half filled while it runs, checked once it is done. */
export function StageMark({ tab, size }: { tab: Step; size: number }) {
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

/** Where the step stands, beside its name in the menu of folded ones. */
export const standsAt = ({ state, note, skipped }: Step): string =>
  skipped ? "not needed" : [state, note].filter(Boolean).join(" · ")

const roundOf = ({ round = 1 }: Step) => (round > 1 ? `round ${round}` : null)

/** What a screen reader hears for the whole button; it replaces what the button holds. */
export const spokenName = (tab: Step): string =>
  [tab.label, roundOf(tab), standsAt(tab)].filter(Boolean).join(", ")

const titleOf = (tab: Step): string =>
  [
    ...new Set([
      tab.label,
      tab.title,
      standsAt(tab),
      tab.hasHumanGate && !tab.skipped && "You approve here",
    ]),
  ]
    .filter(Boolean)
    .join(" · ")

export function StageTab({
  tab,
  current = false,
  onOpen,
}: {
  tab: Step
  current?: boolean
  onOpen?: () => void
}) {
  const round = roundOf(tab)
  return (
    <button
      type="button"
      className="tb-step"
      data-tone={tab.tone}
      data-step={tab.step}
      data-stage={tab.stageId}
      data-executing={tab.executing || undefined}
      data-skipped={tab.skipped || undefined}
      aria-current={current ? "step" : undefined}
      aria-label={spokenName(tab)}
      title={titleOf(tab)}
      onClick={onOpen}
    >
      <StageMark tab={tab} size={14} />
      <span className="tb-step-name">{tab.label}</span>
      {round === null ? null : <small>{round}</small>}
    </button>
  )
}
