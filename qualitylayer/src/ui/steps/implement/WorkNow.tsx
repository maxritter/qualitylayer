// What goes on now, large, with the agent's mark beside it and what it last said below: the lead of the
// build's page and of the checks' page.

import type { ReactNode } from "react"
import { AgentMark } from "../../kit/marks/AgentMark.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { clockWords } from "../progress/work-facts.ts"
import { type BuildNow, saidBefore } from "./build-now.ts"

/** The first sentence leads; what the agent said beyond it is text below. */
function firstSentence(said: string): [lead: string, rest: string] {
  const end = /\.(?=\s+\p{Lu})/u.exec(said)
  return end
    ? [said.slice(0, end.index), said.slice(end.index + 1).trim()]
    : [said.replace(/\.$/, ""), ""]
}

function Said({ at: work, now, most }: { at: BuildNow; now: number; most?: number | undefined }) {
  const lines = saidBefore(work, most)
  if (lines.length === 0) return null
  return (
    <ol className="bp-said" aria-label="What the agent said" data-testid="build-said">
      {lines.map(({ line, at }) => (
        <li key={`${at}:${line}`}>
          <time>{clockWords(at, now)}</time>
          <span>
            <InlineMarkdown text={line} />
          </span>
        </li>
      ))}
    </ol>
  )
}

export function WorkNow({
  at,
  now,
  earlier,
  children,
}: {
  at: BuildNow
  now: number
  /** So many of the agent's earlier sentences stand below; all where it is absent. */
  earlier?: number
  children?: ReactNode
}) {
  const [lead, rest] = firstSentence(at.title)
  return (
    <>
      <span className="bp-mark">
        <AgentMark agent={at.agent} size={18} />
      </span>
      <div>
        <h2>
          <InlineMarkdown text={lead} />
        </h2>
        {rest === "" ? null : (
          <p className="bp-rest">
            <InlineMarkdown text={rest} />
          </p>
        )}
        {at.words === "" ? null : (
          <p role="status">
            <InlineMarkdown text={at.words} />
          </p>
        )}
        <Said at={at} now={now} most={earlier} />
        {children}
      </div>
    </>
  )
}

/** The same over a page or a list that says no more about it. */
export function WorkLead({ at, now }: { at: BuildNow; now: number }) {
  return (
    <div className="bp sl-lead">
      <div className="bp-now" data-state={at.state} data-testid="stage-now">
        <WorkNow at={at} now={now} earlier={1} />
      </div>
    </div>
  )
}
