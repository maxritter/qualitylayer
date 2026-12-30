// What goes on now, large, with the agent's mark beside it and what it last said below: the lead of the
// build's page and of the checks' page.

import type { ReactNode } from "react"
import type { TaskDetail } from "../../api.ts"
import { AgentMark } from "../../kit/marks/AgentMark.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { clockWords } from "../progress/work-facts.ts"
import { type BuildNow, saidBefore } from "./build-now.ts"

function Said({ task, title, now }: { task: TaskDetail; title: string; now: number }) {
  const lines = saidBefore(task, title)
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
  task,
  at,
  now,
  children,
}: {
  task: TaskDetail
  at: BuildNow
  now: number
  children?: ReactNode
}) {
  return (
    <>
      <span className="bp-mark">
        <AgentMark agent={at.agent} size={18} />
      </span>
      <div>
        <h2>
          <InlineMarkdown text={at.title} />
        </h2>
        <p role="status">
          <InlineMarkdown text={at.words} />
        </p>
        <Said task={task} title={at.title} now={now} />
        {children}
      </div>
    </>
  )
}

/** The same over a page or a list that says no more about it. */
export function WorkLead({ task, at, now }: { task: TaskDetail; at: BuildNow; now: number }) {
  return (
    <div className="bp sl-lead">
      <div className="bp-now" data-state={at.state} data-testid="stage-now">
        <WorkNow task={task} at={at} now={now} />
      </div>
    </div>
  )
}
