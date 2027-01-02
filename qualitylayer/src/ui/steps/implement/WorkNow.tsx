// What goes on now, in one line with the agent's mark beside it: the lead of the build's page, of the
// checks' page and of every other step an agent works on.

import type { ReactNode } from "react"
import { AgentMark } from "../../kit/marks/AgentMark.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { clockWords } from "../progress/work-facts.ts"
import type { BuildNow } from "./build-now.ts"
import { Clamped } from "./Clamped.tsx"

const quoteIsOpen = (text: string): boolean =>
  text.split('"').length % 2 === 0 || text.lastIndexOf("“") > text.lastIndexOf("”")

/** The first sentence leads; what the agent said beyond it is text below. A quote is never cut in two. */
function firstSentence(said: string): [lead: string, rest: string] {
  const ends = said.matchAll(/\.(?=\s+\p{Lu})/gu)
  const end = ends.find(({ index }) => !quoteIsOpen(said.slice(0, index)))
  return end
    ? [said.slice(0, end.index), said.slice(end.index + 1).trim()]
    : [said.replace(/\.$/, ""), ""]
}

export function WorkNow({ at, children }: { at: BuildNow; children?: ReactNode }) {
  const [lead, rest] = firstSentence(at.title)
  return (
    <>
      <span className="bp-mark">
        <AgentMark agent={at.agent} size={18} />
      </span>
      <div>
        <h2>
          <Clamped>
            <InlineMarkdown text={lead} />
          </Clamped>
        </h2>
        {rest === "" ? null : (
          <p className="bp-rest">
            <Clamped>
              <InlineMarkdown text={rest} />
            </Clamped>
          </p>
        )}
        {at.words === "" ? null : (
          <p role="status">
            <InlineMarkdown text={at.words} />
          </p>
        )}
        {children}
      </div>
    </>
  )
}

/** The agent's last words since the slice at work began: older ones are about the slice before. */
export function Said({
  at: { said },
  since = 0,
  now,
}: {
  at: BuildNow
  since?: number
  now: number
}) {
  const last = said.at(-1)
  if (last === undefined || last.at < since) return null
  return (
    <p className="bp-said" data-testid="build-said">
      <time>{clockWords(last.at, now)}</time>
      <Clamped>
        <InlineMarkdown text={last.line} />
      </Clamped>
    </p>
  )
}

/** The same over a page or a list that says no more about it. */
export function WorkLead({ at }: { at: BuildNow }) {
  return (
    <div className="bp sl-lead">
      <div className="bp-now" data-state={at.state} data-testid="stage-now">
        <WorkNow at={at} />
      </div>
    </div>
  )
}
