// Setup's three milestones, where the reason line was: done, at work, stopped, or still to come.

import {
  BotIcon,
  CheckIcon,
  CircleXIcon,
  LoaderCircleIcon,
  type LucideIcon,
  ShieldCheckIcon,
  SquareTerminalIcon,
} from "lucide-react"
import { MILESTONES, progressShare, type SetupProgress } from "./setup-flow.ts"

const MILESTONE_ICONS = [ShieldCheckIcon, SquareTerminalIcon, BotIcon]

type MilestoneState = "done" | "work" | "fail" | "next"

/** What each state says and shows; one still to come keeps the milestone's own icon. */
const STATE_LOOKS: Record<MilestoneState, { said: string; icon?: LucideIcon; iconClass?: string }> =
  {
    done: { said: ", done", icon: CheckIcon },
    work: { said: ", in progress", icon: LoaderCircleIcon, iconClass: "size-3.5 animate-spin" },
    fail: { said: ", could not finish", icon: CircleXIcon },
    next: { said: ", next" },
  }

function milestoneState(progress: SetupProgress, at: number): MilestoneState {
  if (progress.phase === "opening" || at < progress.at) return "done"
  if (at > progress.at) return "next"
  return progress.phase === "failed" ? "fail" : "work"
}

function progressWords(progress: SetupProgress): string {
  if (progress.phase === "opening") return "QualityLayer is ready"
  if (progress.phase === "failed") return "Setup could not finish"
  return `${MILESTONES[progress.at]?.label ?? ""}, ${Math.round(progressShare(progress) * 100)} percent`
}

export function Milestones({ progress }: { progress: SetupProgress }) {
  return (
    <>
      <span className="q-onb-bar" aria-hidden="true">
        <i style={{ transform: `scaleX(${progressShare(progress)})` }} />
      </span>
      <ol className="q-onb-ms" aria-label="Setting up QualityLayer">
        {MILESTONES.map((milestone, at) => {
          const now = milestoneState(progress, at)
          const look = STATE_LOOKS[now]
          const Icon = look.icon ?? MILESTONE_ICONS[at] ?? BotIcon
          return (
            <li key={milestone.id} className={now} data-milestone={milestone.id}>
              <Icon className={look.iconClass ?? "size-3.5"} aria-hidden="true" />
              {milestone.label}
              <span className="sr-only">{look.said}</span>
            </li>
          )
        })}
      </ol>
      <span className="sr-only" role="status">
        {progressWords(progress)}
      </span>
    </>
  )
}
