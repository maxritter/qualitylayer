// The second row of a task, where the person is: every step by its name, for three of them or for ten, then
// the code and the steps' files, and on the right what moves around in the open one (bar-slots.tsx). What does not fit folds into a
// counted menu (bar-fold.ts); only below that does the row scroll.

import {
  ChevronDownIcon,
  CodeXmlIcon,
  FileDiffIcon,
  MapPinIcon,
  NetworkIcon,
  RadioIcon,
  ShieldCheckIcon,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { FlowStepId } from "../../core/flow.ts"
import { FileIcon } from "../kit/marks/FileIcon.tsx"
import type { StageTab as Step } from "../model.ts"
import { fitsWhole, foldSteps, LINK, type Piece, wholeRow } from "./bar-fold.ts"
import { useTaskBar } from "./bar-slots.tsx"
import { StageMark, StageTab, standsAt } from "./StageTab.tsx"
import { moveAlongSteps, showCurrentStep } from "./step-keys.ts"
import { useMeasured, widthsIn } from "./use-measured.ts"
import "./task-bar.css"
import "./page-tools.css"

export const STEP_ICON = {
  plan: NetworkIcon,
  implement: CodeXmlIcon,
  verify: ShieldCheckIcon,
} satisfies Record<FlowStepId, typeof NetworkIcon>

/** The step's icon, for its read-only shared page and a factory's drawing (the row draws rings). */
export function StepGlyph({ step, className }: { step: FlowStepId; className?: string }) {
  const Icon = STEP_ICON[step]
  return <Icon className={className} aria-hidden="true" />
}

/** The way back to the step that runs, from another one or from an earlier round of it. */
export type LiveStageJump = {
  stageLabel: string
  round?: number
  /** Whether an agent works there; without one the task only stands there. */
  working: boolean
  onJump: () => void
}

/** The task's changed files, and whether they are open. */
export type CodeTab = { files: number; open: boolean; onOpen: () => void }

function FoldedSteps({
  tabs,
  words,
  onOpen,
}: {
  tabs: readonly Step[]
  words: string
  onOpen: (key: string) => void
}) {
  const [first] = tabs
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            className="tb-step tb-folded"
            aria-label={`${words}: show them`}
            data-testid="folded-steps"
          />
        }
      >
        {first ? <StageMark tab={first} size={14} /> : null}
        <span>{words}</span>
        <ChevronDownIcon size={12} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="tb-menu">
        {tabs.map((tab) => (
          <DropdownMenuItem key={tab.key} onClick={() => onOpen(tab.key)}>
            <StageMark tab={tab} size={14} />
            {tab.label}
            <span className="tb-menu-note">{standsAt(tab)}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The task's changed files, the same from every step. */
export function CodeTabButton({
  files,
  open,
  onOpen,
}: Omit<CodeTab, "onOpen"> & { onOpen?: () => void }) {
  const count = files === 1 ? "1 file" : `${files} files`
  return (
    <button
      type="button"
      className="tb-step tb-code"
      data-testid={onOpen ? "code-tab" : undefined}
      aria-current={open ? "page" : undefined}
      aria-label={`Code, ${count}`}
      title={`The change: ${count}. The same from every step.`}
      onClick={onOpen}
    >
      <FileDiffIcon size={14} aria-hidden="true" />
      <span>Code</span>
      <small>{files}</small>
    </button>
  )
}

/** The steps' Markdown files, and whether one is read. */
export type MarkdownTab = { open: boolean; onOpen: () => void }

/** The files behind the steps, one click from every step. */
export function MarkdownTabButton({
  open,
  onOpen,
}: Omit<MarkdownTab, "onOpen"> & { onOpen?: () => void }) {
  return (
    <button
      type="button"
      className="tb-step tb-code tb-md"
      data-testid={onOpen ? "markdown-tab" : undefined}
      aria-current={open ? "page" : undefined}
      title="The Markdown files behind the steps"
      onClick={onOpen}
    >
      <FileIcon path="step.md" size={16} />
      <span>Markdown</span>
    </button>
  )
}

function LiveLink({ live }: { live: LiveStageJump }) {
  const { stageLabel, round = 1, working, onJump } = live
  return (
    <button
      type="button"
      className="tb-live"
      data-testid="live-stage-pill"
      title={`Back to ${working ? "what runs now" : "where the task stands"}: ${stageLabel}`}
      onClick={onJump}
    >
      {working ? (
        <RadioIcon size={13} aria-hidden="true" />
      ) : (
        <MapPinIcon size={13} aria-hidden="true" />
      )}
      {working ? "Live" : "Current"}
      {/* Where it leads is a step of this row already: its name goes before any step's. */}
      <span className="tb-w1">
        · {stageLabel}
        {round > 1 ? ` R${round}` : ""}
      </span>
    </button>
  )
}

/** What stands beside the steps takes this much, with its words or without them. */
function takenBeside(row: HTMLElement, nav: HTMLElement | null, compact: boolean): number {
  row.toggleAttribute("data-compact", compact)
  const { paddingLeft, paddingRight } = getComputedStyle(row)
  const beside = [...row.children].filter((child) => child !== nav && !child.matches(".tb-ruler"))
  return (
    beside.reduce((sum, child) => sum + (child as HTMLElement).offsetWidth, 0) +
    (Number.parseFloat(paddingLeft) || 0) +
    (Number.parseFloat(paddingRight) || 0)
  )
}

/** The row's pieces at its width; the page's tools give up their words before a step gives up its name. */
function usePieces(tabs: readonly Step[], current: number) {
  const row = useRef<HTMLDivElement | null>(null)
  const nav = useRef<HTMLElement | null>(null)
  const ruler = useRef<HTMLDivElement | null>(null)
  const tools = useRef<HTMLSpanElement | null>(null)
  const [state, setState] = useState<{ pieces: Piece[]; key: string }>({ pieces: [], key: "" })
  useMeasured(row, tools, () => {
    const el = row.current
    if (el === null || el.clientWidth === 0) return
    const all = widthsIn(ruler.current)
    const widths = all.slice(0, tabs.length)
    // The tabs after the steps, each with the room before it.
    const code = all.slice(tabs.length).reduce((sum, width) => sum + width + 30, 0)
    const room = (compact: boolean) => el.clientWidth - code - takenBeside(el, nav.current, compact)
    const wide = fitsWhole(widths, room(false), LINK.wide)
    const pieces = wide ? wholeRow(tabs) : foldSteps(tabs, widths, current, room(true))
    el.toggleAttribute("data-tight", !wide)
    const key = JSON.stringify(pieces)
    setState((was) => (was.key === key ? was : { pieces, key }))
  })
  const fresh = state.pieces.at(-1)?.to === tabs.length - 1
  return { row, nav, ruler, tools, pieces: fresh ? state.pieces : wholeRow(tabs) }
}

function placeOf(tabs: readonly Step[], step: FlowStepId | null, activeKey: string | undefined) {
  const named = tabs.findIndex(
    ({ key, stageId }) =>
      key === activeKey || (stageId !== undefined && activeKey === `stage:${stageId}`),
  )
  return named >= 0
    ? named
    : tabs.findIndex((tab) => tab.stageId === undefined && tab.step === step)
}

export function StepTrack({
  tabs,
  step,
  activeKey,
  onOpen,
  live = null,
  code,
  markdown,
}: {
  tabs: readonly Step[]
  /** The step in view; null where none of them is (an artifact, a file). */
  step: FlowStepId | null
  /** The tab in view, or `stage:<id>` for one of a factory's own. */
  activeKey?: string
  onOpen: (key: string) => void
  live?: LiveStageJump | null
  code?: CodeTab | undefined
  /** Absent until a step has its file. */
  markdown?: MarkdownTab | undefined
}) {
  const at = placeOf(tabs, step, activeKey)
  const files = code?.files ?? 0
  const { row, nav, ruler, tools, pieces } = usePieces(tabs, at)
  const { place: host } = useTaskBar()
  useEffect(() => {
    host.set(tools.current)
    return () => host.set(null)
  }, [host, tools])
  useEffect(() => showCurrentStep(nav.current))
  const reads = code?.open !== true && markdown?.open !== true
  const draw = ({ from, to, words }: Piece) => {
    const tab = tabs[from]
    if (tab === undefined) return null
    if (words !== null)
      return (
        <FoldedSteps key={tab.key} tabs={tabs.slice(from, to + 1)} words={words} onOpen={onOpen} />
      )
    return (
      <StageTab
        key={tab.key}
        tab={tab}
        current={reads && from === at}
        onOpen={() => onOpen(tab.key)}
      />
    )
  }
  return (
    <div className="tb-steps" ref={row} data-testid="task-steps">
      <div className="tb-ruler" ref={ruler} aria-hidden="true" inert>
        {tabs.map((tab) => (
          <StageTab key={tab.key} tab={tab} />
        ))}
        {files > 0 ? <CodeTabButton files={files} open={false} /> : null}
        {markdown ? <MarkdownTabButton open={false} /> : null}
      </div>
      {tabs.length > 0 || files > 0 ? (
        <nav ref={nav} aria-label="The task’s steps" onKeyDown={moveAlongSteps}>
          {pieces.map(draw)}
          {code !== undefined && files > 0 ? <CodeTabButton {...code} /> : null}
          {markdown ? <MarkdownTabButton {...markdown} /> : null}
        </nav>
      ) : null}
      {live ? <LiveLink live={live} /> : null}
      <span className="tb-tools" ref={tools} data-testid="place-tools" />
    </div>
  )
}
