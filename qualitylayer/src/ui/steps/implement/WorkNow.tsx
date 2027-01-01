// What goes on now, in one line with the agent's mark beside it: the lead of the build's page, of the
// checks' page and of every other step an agent works on.

import type { ReactNode } from "react"
import { AgentMark } from "../../kit/marks/AgentMark.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import type { BuildNow } from "./build-now.ts"

/** The first sentence leads; what the agent said beyond it is text below. */
function firstSentence(said: string): [lead: string, rest: string] {
  const end = /\.(?=\s+\p{Lu})/u.exec(said)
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
        {children}
      </div>
    </>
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
