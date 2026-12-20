// The task's step track: inline 3-step rings in the header for ql/standard (App Model:
// steps-in-header.html), and a full-width second-row strip for 4+ custom factory stages so
// the header's primary decision button is never crowded or collapsed into anonymous dots.

import {
  ChevronDownIcon,
  CodeXmlIcon,
  FactoryIcon,
  NetworkIcon,
  RadioIcon,
  ScanEyeIcon,
  ShieldCheckIcon,
  UserRoundIcon,
} from "lucide-react"
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { FlowStepId } from "../../core/flow.ts"
import type { StageTab } from "../model.ts"
import { StepRing } from "../sidebar/StepMark.tsx"
import { ApprovesIcon } from "./approves.tsx"
import "./step-track.css"

const STEP_ICON = {
  plan: NetworkIcon,
  implement: CodeXmlIcon,
  verify: ShieldCheckIcon,
} satisfies Record<FlowStepId, typeof NetworkIcon>

/** The step's icon, for a step page's title and its read-only shared host (the track draws rings). */
export function StepGlyph({ step, className }: { step: FlowStepId; className?: string }) {
  const Icon = STEP_ICON[step]
  return <Icon className={className} aria-hidden="true" />
}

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

export type LiveStageJump = {
  stageLabel: string
  round?: number
  onJump: () => void
}

export type FactoryChipLink = {
  id: string
  name: string
  onOpen: () => void
}

function nextFocusIndex(key: string, current: number, total: number) {
  if (key === "Home") return 0
  if (key === "End") return total - 1
  const delta = key === "ArrowRight" ? 1 : -1
  return (current + delta + total) % total
}

function handleStepTrackKeyDown(event: KeyboardEvent<HTMLElement>, nav: HTMLElement | null) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
  const buttons = [...(nav?.querySelectorAll<HTMLButtonElement>("button.q-tab") ?? [])]
  const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
  if (current < 0 || buttons.length === 0) return
  const next = nextFocusIndex(event.key, current, buttons.length)
  event.preventDefault()
  buttons[next]?.focus()
  buttons[next]?.scrollIntoView?.({ block: "nearest", inline: "nearest" })
}

function scrollCurrentStepIntoView(nav: HTMLElement | null) {
  const current = nav?.querySelector<HTMLElement>('[aria-current="step"]')
  if (!nav || !current || nav.scrollWidth <= nav.clientWidth) return
  const box = nav.getBoundingClientRect()
  const at = current.getBoundingClientRect()
  if (at.left >= box.left && at.right <= box.right) return
  nav.scrollLeft += at.left - box.left - (box.width - at.width) / 2
}

function isTabCurrent(tab: StageTab, step: FlowStepId | null, activeKey?: string): boolean {
  if (activeKey !== undefined && activeKey !== "") {
    if (tab.stageId && activeKey === `stage:${tab.stageId}`) return true
    if (tab.key === activeKey) return true
    if (tab.stageId && activeKey === tab.stageId) return true
  }
  return tab.stageId === undefined && tab.step === step
}

function StepTabButton({
  tab,
  current,
  approves,
  progress,
  look,
  onOpen,
}: {
  tab: StageTab
  current: boolean
  approves: boolean
  progress: boolean
  look: "header" | "strip"
  onOpen: (key: string) => void
}) {
  // A step's own ring: empty before it is reached, half filled while it runs, checked once done.
  const fill = TONE_FILL[tab.tone] ?? 0.5
  const note =
    tab.note !== undefined ? (
      <small className="ir-step-note">{tab.note}</small>
    ) : progress && tab.state !== "" ? (
      <small className="ir-step-state">{tab.state}</small>
    ) : null
  const isCustomStrip = look === "strip" && tab.stageId !== undefined
  const ariaParts = [
    tab.label,
    tab.round && tab.round > 1 ? `round ${tab.round}` : null,
    tab.skipped ? "skipped" : tab.state || null,
    tab.hasHumanGate ? "human approval gate" : null,
  ].filter(Boolean)
  return (
    <button
      type="button"
      className="q-tab"
      data-tone={tab.tone}
      data-step={tab.step}
      data-stage={tab.stageId}
      data-executing={tab.executing ? "true" : undefined}
      data-skipped={tab.skipped ? "true" : undefined}
      data-gate={tab.hasHumanGate ? "true" : undefined}
      aria-current={current ? "step" : undefined}
      aria-label={ariaParts.join(", ")}
      title={[tab.title, progress || isCustomStrip ? tab.state : null].filter(Boolean).join(" · ")}
      onClick={() => onOpen(tab.key)}
    >
      <span
        className="ir-step-symbol"
        aria-hidden="true"
        data-step={tab.step}
        data-who={TONE_WHO[tab.tone] ?? "todo"}
      >
        {tab.review ? (
          <ScanEyeIcon size={look === "header" ? 14 : 16} />
        ) : (
          <StepRing fill={fill} size={look === "header" ? 14 : 16} />
        )}
      </span>
      <span className="ir-track-label">
        {tab.label}
        {tab.round !== undefined && tab.round > 1 ? (
          <small className="ir-stage-round">R{tab.round}</small>
        ) : null}
        {note}
      </span>
      {isCustomStrip && tab.hasHumanGate ? (
        <span className="ir-stage-gate-mark" title="Human approval gate" aria-hidden="true">
          <UserRoundIcon size={11} />
        </span>
      ) : approves && tab.approves !== false ? (
        <ApprovesIcon step={tab.step} />
      ) : null}
    </button>
  )
}

function AllStagesPopover({
  tabs,
  step,
  activeKey,
  onOpen,
}: {
  tabs: readonly StageTab[]
  step: FlowStepId | null
  activeKey?: string
  onOpen: (key: string) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className="ir-all-stages-btn"
        aria-label="All stages"
        data-testid="all-stages-trigger"
      >
        <span>All stages</span>
        <ChevronDownIcon size={12} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="ir-all-stages-pop w-60 p-1.5">
        <ul className="ir-all-stages-list" aria-label="All stages">
          {tabs.map((tab) => {
            const current = isTabCurrent(tab, step, activeKey)
            return (
              <li key={tab.key}>
                <button
                  type="button"
                  className="ir-all-stages-row"
                  aria-current={current ? "step" : undefined}
                  onClick={() => {
                    onOpen(tab.key)
                    setOpen(false)
                  }}
                >
                  <span
                    className="ir-step-symbol"
                    aria-hidden="true"
                    data-step={tab.step}
                    data-who={TONE_WHO[tab.tone] ?? "todo"}
                  >
                    <StepRing fill={TONE_FILL[tab.tone] ?? 0.5} size={13} />
                  </span>
                  <span className="ir-all-stages-name">{tab.label}</span>
                  {tab.round && tab.round > 1 ? (
                    <span className="ir-stage-round">R{tab.round}</span>
                  ) : null}
                  {tab.state ? <span className="ir-all-stages-state">{tab.state}</span> : null}
                </button>
              </li>
            )
          })}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

export function StepTrack({
  tabs,
  step,
  activeKey,
  onOpen,
  approves = false,
  progress = false,
  starting = false,
  look = "strip",
  livePill,
  factoryChip,
}: {
  tabs: StageTab[]
  /** The step in view. */
  step: FlowStepId | null
  /** Exact viewed tab key or `stage:<id>` for multi-stage factory runs. */
  activeKey?: string
  onOpen: (key: string) => void
  /** Mark the approval steps with a person; only a task does. */
  approves?: boolean
  /** Say each step's progress beside its name ("6/11"): a teammate's header has no gate row to say it. */
  progress?: boolean
  /** The Plan is approved and the build waits to be started: the handoff after Plan turns amber. */
  starting?: boolean
  /** In the task header after the title, or the strip under the shell's one-row bar. */
  look?: "header" | "strip"
  /** Quiet jump pill shown when viewing a stage/attempt other than the executing one. */
  livePill?: LiveStageJump | null
  /** Quiet custom factory link shown only for non-default factories. */
  factoryChip?: FactoryChipLink | null
}) {
  // A row narrower than its steps scrolls sideways: the step in view is brought into it, so the
  // person sees where they are (Verify on a phone sits past the right edge otherwise).
  const row = useRef<HTMLElement>(null)
  const isFactoryStrip = look === "strip" && tabs.length >= 4
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new step or a new set of steps moves the current one
  useLayoutEffect(() => scrollCurrentStepIntoView(row.current), [step, activeKey, tabs.length])
  // An earlier task has no steps to draw.
  if (tabs.length === 0) return null

  const nav = (
    <nav
      ref={row}
      className="ir-inline-steps"
      aria-label="The task’s steps"
      data-look={look}
      data-steps={tabs.length}
      data-factory-strip={isFactoryStrip ? "true" : undefined}
      data-waiting={starting}
      onKeyDown={(event) => handleStepTrackKeyDown(event, row.current)}
    >
      {tabs.map((tab) => (
        <StepTabButton
          key={tab.key}
          tab={tab}
          current={isTabCurrent(tab, step, activeKey)}
          approves={approves}
          progress={progress}
          look={look}
          onOpen={onOpen}
        />
      ))}
    </nav>
  )

  if (!isFactoryStrip && !livePill && !factoryChip) return nav

  return (
    <div
      className="ir-factory-strip-bar"
      data-testid={isFactoryStrip ? "factory-step-strip" : "step-track-bar"}
      data-factory-strip={isFactoryStrip ? "true" : undefined}
    >
      {nav}
      <div className="ir-factory-strip-meta">
        {livePill ? (
          <button
            type="button"
            className="ir-live-pill"
            data-testid="live-stage-pill"
            onClick={livePill.onJump}
            title={`Jump to executing stage: ${livePill.stageLabel}`}
          >
            <RadioIcon size={12} aria-hidden="true" />
            <span>
              Live · {livePill.stageLabel}
              {livePill.round && livePill.round > 1 ? ` R${livePill.round}` : ""}
            </span>
          </button>
        ) : null}
        {factoryChip ? (
          <button
            type="button"
            className="ir-factory-chip"
            data-testid="task-factory-chip"
            onClick={factoryChip.onOpen}
            title={`Open factory ${factoryChip.name}`}
          >
            <FactoryIcon size={12} aria-hidden="true" />
            <span>{factoryChip.name}</span>
          </button>
        ) : null}
        {isFactoryStrip ? (
          <AllStagesPopover tabs={tabs} step={step} activeKey={activeKey} onOpen={onOpen} />
        ) : null}
      </div>
    </div>
  )
}
