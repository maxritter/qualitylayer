// A task's current step as one small ring that fills as the task goes on (Max, 11 November 2026: D ·
// Progress ring), the way Linear draws an issue's status. Home's rows and the sidebar's task rows wear
// it; the header's track (StepTrack.tsx) draws one ring per step. App Model: marks.jsx StepMark and
// StepRing, on Home (attention.jsx) and the sidebar row (shell.jsx).

import type { FlowStepId } from "../../core/flow.ts"
import type { RowTone } from "../home-rows.ts"
import "./step-mark.css"

/** The mark's states, as the header's: done, yours, an agent at work (quiet is alive), stopped. Waiting is plain. */
const WHO: Record<RowTone, "done" | "you" | "agent" | "stop" | "todo"> = {
  done: "done",
  you: "you",
  work: "agent",
  quiet: "agent",
  stop: "stop",
  wait: "todo",
}

const NAME: Record<FlowStepId, string> = { plan: "Plan", implement: "Implement", verify: "Verify" }
const AT: Record<FlowStepId, number> = { plan: 0, implement: 1, verify: 2 }

/** The ring: dashed and empty before it is reached, a wedge of `fill` (0–1) while it runs, a check once done. */
export function StepRing({ fill, size = 14 }: { fill: number; size?: number }) {
  const r = 3
  const round = 2 * Math.PI * r
  return (
    <svg
      className="ql-step-ring"
      viewBox="0 0 16 16"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      {fill >= 1 ? (
        <>
          <circle className="ql-step-ring-done" cx="8" cy="8" r="7" />
          <path className="ql-step-ring-check" d="M5.1 8.3l2 2 3.8-4.1" />
        </>
      ) : (
        <circle className="ql-step-ring-edge" cx="8" cy="8" r="6.2" />
      )}
      {fill > 0 && fill < 1 ? (
        <circle
          className="ql-step-ring-fill"
          cx="8"
          cy="8"
          r={r}
          strokeWidth={2 * r}
          strokeDasharray={`${fill * round} ${round}`}
          transform="rotate(-90 8 8)"
        />
      ) : null}
    </svg>
  )
}

export function StepMark({
  step,
  tone,
  label,
  size = "md",
  named = false,
}: {
  step: FlowStepId
  tone: RowTone
  /** Said to a screen reader and shown as the tooltip; without it the mark is decoration beside its words. */
  label?: string
  size?: "sm" | "md"
  /** The step's name beside the ring (the sidebar's row, which has no other word for it), or the
   *  name of the factory's own stage that stands there. */
  named?: boolean | string
}) {
  const who = WHO[tone]
  // One ring for the whole task: a quarter more per step, full and checked once Verify is done.
  const fill = who === "done" && step === "verify" ? 1 : (AT[step] + 1) / 4
  return (
    <span
      className="ql-step-mark"
      data-who={who}
      data-size={size}
      data-step={step}
      {...(label !== undefined
        ? { role: "img", "aria-label": label, title: label }
        : { "aria-hidden": true })}
    >
      <StepRing fill={fill} size={size === "sm" ? 13 : 14} />
      {named ? (
        <span className="ql-step-name" aria-hidden="true">
          {typeof named === "string" ? named : NAME[step]}
        </span>
      ) : null}
    </span>
  )
}
