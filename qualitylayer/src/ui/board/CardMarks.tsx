// The small marks on a Board card: its label, factory, machine and agent, what an idea brings along,
// and how far the task behind it is.

import { CircleDot, Copy, Factory, LockKeyhole, Monitor, Tag } from "lucide-react"
import type { ReactNode } from "react"
import type { BoardCard, BoardContext, BoardLive } from "../../core/board/types.ts"
import { STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { ago, useNow } from "../hooks.ts"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import { StepRing } from "../sidebar/StepMark.tsx"
import { CONTEXT_ICONS } from "./BoardParts.tsx"
import { agentName, CONTEXT_NAMES, stepIndex } from "./presentation.ts"

export function LabelChip({ name }: { name?: string }) {
  if (!name) return null
  return (
    <span className="bb-label" title={`Label ${name}`}>
      <Tag size={11} aria-hidden="true" />
      <span>{name}</span>
    </span>
  )
}

export function IssueChip({ issue }: { issue: BoardCard["issue"] }) {
  if (!issue) return null
  return (
    <span className="bb-label" title={`Issue #${issue.number} in ${issue.repository}`}>
      <CircleDot size={11} aria-hidden="true" />
      <span>#{issue.number}</span>
    </span>
  )
}

/** What sorting asks about an idea, answered with one click. */
export function CardQuestion({
  card,
  answer,
}: {
  card: BoardCard
  answer?: (choice: string) => void
}) {
  const asked = card.question
  if (!asked || asked.answer !== undefined || !answer) return null
  return (
    <fieldset className="bb-question">
      <legend>{asked.text}</legend>
      {asked.options.map((option, at) => (
        <button key={option} type="button" onClick={() => answer(option)}>
          <b aria-hidden="true">{at + 1}</b>
          {option}
        </button>
      ))}
    </fieldset>
  )
}

export function SameAs({ id, merge }: { id?: string; merge?: () => void }) {
  if (!id || !merge) return null
  return (
    <div className="bb-same">
      <Copy size={13} aria-hidden="true" />
      <span>Same as {id}?</span>
      <button type="button" aria-label={`Merge into ${id}`} onClick={merge}>
        Merge
      </button>
    </div>
  )
}

export function FactoryChip({ factory, why }: { factory: BoardCard["factory"]; why?: string }) {
  if (!factory || factory.id === STANDARD_FACTORY_ID) return null
  return (
    <span
      className="bb-label"
      title={`Run with ${factory.id}${why ? `: ${why}` : ""}`}
      data-testid="board-card-factory"
    >
      <Factory size={11} aria-hidden="true" />
      <span>{factory.id.split("/").pop() ?? factory.id}</span>
    </span>
  )
}

export function MachineChip({ label, offline }: { label: string; offline?: boolean }) {
  const text = offline ? `${label} · Offline` : label
  return (
    <span className={`bb-machine-chip ${offline ? "bb-machine-offline" : ""}`} title={text}>
      <Monitor size={11} aria-hidden="true" />
      <span>{text}</span>
    </span>
  )
}

/** How long the agent works or waits; it counts on while the page stays open. */
function Since({ at }: { at: number }) {
  return ago(at, useNow(true, 60_000))
}

/** The agent on a card at work: its mark and since when, or its name while no time is known. */
export function CardAgent({
  card: { agent, live },
  missing,
  machineLabel,
}: {
  card: BoardCard
  /** Why it cannot run where the card does: "Not installed". */
  missing?: string
  machineLabel?: string
}) {
  const name = agentName(agent)
  const where = missing && machineLabel ? ` on ${machineLabel}` : ""
  return (
    <span
      className="bb-agent"
      title={missing ? `${name} ${missing.toLowerCase()}${where}` : name}
      data-missing={missing !== undefined}
    >
      <AgentMark agent={agent} title={missing || live?.since ? name : undefined} />
      {missing ?? (live?.since ? <Since at={live.since} /> : name)}
    </span>
  )
}

/** The task's three steps: done, the one in work, still to come. */
export function StepTrack({ card }: { card: BoardCard }) {
  const at = stepIndex(card)
  return (
    <span className="bb-mini-track" aria-hidden="true">
      {[0, 1, 2].map((step) => (
        <span key={step} data-who={step > at ? "todo" : undefined}>
          <StepRing size={12} fill={step < at ? 1 : step === at ? 0.5 : 0} />
        </span>
      ))}
    </span>
  )
}

/** One part for each slice: the built ones filled, the one in work half. */
export function SliceBar({ at, of }: NonNullable<BoardLive["slice"]>) {
  return (
    <span className="bb-slices" aria-hidden="true">
      {Array.from({ length: of }, (_, index) => index + 1).map((slice) => (
        <i key={slice} data-at={slice < at ? "done" : slice === at ? "now" : undefined} />
      ))}
    </span>
  )
}

const contextWords = (kind: BoardContext["kind"], count: number) => {
  const word = kind === "feedback" ? "comment" : CONTEXT_NAMES[kind].toLowerCase()
  return `${count} ${word}${count === 1 ? "" : "s"}`
}

function Badge({ words, children }: { words: string; children: ReactNode }) {
  return (
    <span role="img" title={words} aria-label={words}>
      {children}
    </span>
  )
}

/** What an idea waits for, what it brings along, and the agent that added it. */
export function IdeaBadges({ card, waiting }: { card: BoardCard; waiting?: WaitingFor }) {
  const { addedBy, addedFrom, issue } = card
  // The issue's own text is behind its number.
  const context = card.context.filter((item) => !issue || item.source !== `GitHub #${issue.number}`)
  return (
    <small className="bb-context-badges">
      {waiting && (
        <Badge words={waiting.words}>
          <LockKeyhole size={13} />
          {waiting.id}
        </Badge>
      )}
      {(Object.keys(CONTEXT_NAMES) as BoardContext["kind"][]).map((kind) => {
        const count = context.filter((item) => item.kind === kind).length
        if (!count) return null
        const Icon = CONTEXT_ICONS[kind]
        return (
          <Badge key={kind} words={contextWords(kind, count)}>
            <Icon size={14} />
            {count > 1 && count}
          </Badge>
        )
      })}
      {addedBy && (
        <Badge words={addedWords(addedBy, addedFrom)}>
          <AgentMark agent={addedBy} />
          {addedFrom ? `from ${addedFrom}` : agentName(addedBy)}
        </Badge>
      )}
    </small>
  )
}

/** The card this one waits for, and that in words. */
export type WaitingFor = { id: string; words: string }

export const addedWords = (agent: string, from?: string) =>
  `Added by ${agentName(agent)}${from ? ` while it built ${from}` : ""}`
