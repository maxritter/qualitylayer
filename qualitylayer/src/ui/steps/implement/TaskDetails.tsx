// One task opened: a sentence, what its agent says now, then the agents' card behind three closed
// toggles.

import { BotIcon, CopyIcon, FlaskConicalIcon, ListChecksIcon, type LucideIcon } from "lucide-react"
import { useState } from "react"
import { WhoMark } from "../../kit/WhoMark.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import type { TaskCard } from "./view.ts"

/** The first sentence of a card's objective, read across its wrapped lines. */
export function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim()
  return /^.*?[.!?](?=\s|$)/.exec(flat)?.[0] ?? flat
}

type Part = "files" | "test" | "done"
type Toggle = { part: Part; label: string; icon: LucideIcon; count?: number }

function togglesOf({ files, testFirst, dod }: TaskCard): Toggle[] {
  const toggles: Toggle[] = []
  if (files.length > 0)
    toggles.push({ part: "files", label: "Files", icon: CopyIcon, count: files.length })
  if (testFirst !== undefined)
    toggles.push({ part: "test", label: "Test first", icon: FlaskConicalIcon })
  if (dod.length > 0)
    toggles.push({ part: "done", label: "Done when", icon: ListChecksIcon, count: dod.length })
  return toggles
}

function CardPart({ part, card }: { part: Part; card: TaskCard }) {
  if (part === "test")
    return (
      <p className="sp-task-body" data-testid="task-test-first">
        <InlineMarkdown text={card.testFirst ?? ""} />
      </p>
    )
  if (part === "done")
    return (
      <ul className="sp-task-done" data-testid="task-done-when">
        {card.dod.map((line) => (
          <li key={line}>
            <InlineMarkdown text={line} />
          </li>
        ))}
      </ul>
    )
  return (
    <ul className="sp-task-files" data-testid="task-files">
      {card.files.map((path) => (
        <li key={path}>
          <code>{path}</code>
        </li>
      ))}
    </ul>
  )
}

function AgentsCard({ card, toggles }: { card: TaskCard; toggles: readonly Toggle[] }) {
  const [open, setOpen] = useState<readonly Part[]>([])
  const flip = (part: Part) =>
    setOpen(open.includes(part) ? open.filter((each) => each !== part) : [...open, part])
  return (
    <>
      <div className="sp-task-card" data-testid="task-card-toggles">
        <span className="sp-task-card-l">
          <BotIcon className="size-3.5" aria-hidden="true" />
          Agents' card
        </span>
        {toggles.map(({ part, label, icon: Icon, count }) => (
          <button
            key={part}
            type="button"
            className="sp-task-toggle"
            aria-expanded={open.includes(part)}
            onClick={() => flip(part)}
          >
            <Icon className="size-3.5" aria-hidden="true" />
            {label}
            {count === undefined ? null : <span className="n">{count}</span>}
          </button>
        ))}
      </div>
      {toggles.map(({ part }) =>
        open.includes(part) ? <CardPart key={part} part={part} card={card} /> : null,
      )}
    </>
  )
}

export function TaskDetails({ card, id }: { card: TaskCard; id: string }) {
  const toggles = togglesOf(card)
  return (
    <section
      id={id}
      aria-label={`Details for ${card.id}`}
      className="sp-task-detail"
      data-testid="task-detail"
    >
      {card.objective ? (
        <p className="sp-task-sentence">
          <InlineMarkdown text={firstSentence(card.objective)} />
        </p>
      ) : null}
      {card.line ? (
        <p className="sp-task-line" data-testid="task-line">
          <WhoMark who="agent" running />
          <b>In work</b>
          <span>{card.line}</span>
        </p>
      ) : null}
      {toggles.length > 0 ? <AgentsCard card={card} toggles={toggles} /> : null}
    </section>
  )
}
