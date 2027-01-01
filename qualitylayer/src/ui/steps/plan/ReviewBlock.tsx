// Redesigned Plan review card: reviewer AgentMark, semantic status pill, and flat findings list.

import {
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  HelpCircleIcon,
  MinusCircleIcon,
} from "lucide-react"
import { useState } from "react"
import { parseRoute, routeHash } from "../../hooks.ts"
import { AgentMark } from "../../kit/marks/AgentMark.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { type Backing, type ReviewView, slugOf } from "./plan-reviews.ts"
import {
  agentOf,
  type FindingStance,
  parseFindingAnswer,
  parseReviewerIdentity,
  reviewRuns,
  reviewStatusOf,
} from "./review-status.ts"

export { reviewStatusOf }

function readIn(file: string, heading: string): void {
  const route = parseRoute(window.location.hash)
  if (route.view !== "task") return
  window.location.hash = routeHash({
    view: "task",
    id: route.id,
    doc: file,
    at: slugOf(heading),
  })
}

const COUNT_WORDS = ["", "", "Both", "All three"]

const backedBy = (names: readonly string[]): string =>
  `${names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`} back it`

function BackingLine({ backing, answer }: { backing: Backing; answer: string }) {
  const everyone = backing.kind === "all"
  return (
    <span className="pl-back" data-testid="finding-backing" data-backing={backing.kind}>
      {everyone ? (
        <span className="who" title={backedBy(backing.backers)}>
          {backing.backers.map((name) => (
            <AgentMark key={name} agent={agentOf(name)} size={12} />
          ))}
          {COUNT_WORDS[backing.backers.length] ?? `All ${backing.backers.length}`} ·
        </span>
      ) : (
        backing.backers.map((name, i) => (
          <span className="who" key={name}>
            <AgentMark agent={agentOf(name)} size={12} />
            {name}
            {backing.secondRound === true ? ", second round" : ""}
            {i === backing.backers.length - 1 ? " ·" : ","}
          </span>
        ))
      )}
      {backing.objections.map((o) => (
        <span className="who no" key={o.name}>
          <AgentMark agent={agentOf(o.name)} size={12} />
          {o.name} disagrees{o.reason !== "" ? `: ${o.reason}` : ""} ·
        </span>
      ))}
      {backing.silent.map((name) => (
        <span className="who no" key={name}>
          <AgentMark agent={agentOf(name)} size={12} />
          {name} gave no readable answer ·
        </span>
      ))}
      <span className="a">
        <InlineMarkdown text={answer} />
      </span>
    </span>
  )
}

function FindingStanceIcon({ stance }: { stance: FindingStance }) {
  if (stance === "taken")
    return <CheckCircle2Icon className="pl-f-ic taken" size={14} aria-hidden="true" />
  if (stance === "kept")
    return <MinusCircleIcon className="pl-f-ic kept" size={14} aria-hidden="true" />
  if (stance === "ask")
    return <HelpCircleIcon className="pl-f-ic waiting" size={14} aria-hidden="true" />
  return <ClockIcon className="pl-f-ic waiting" size={14} aria-hidden="true" />
}

function ReviewerIdentity({ review }: { review: ReviewView }) {
  if (review.panel !== undefined) {
    return (
      <>
        <b>Review panel</b>
        <span className="pl-panel" data-testid="review-panel">
          {review.panel.map((name) => (
            <span key={name}>
              <AgentMark agent={agentOf(name)} size={14} />
              {name}
            </span>
          ))}
        </span>
      </>
    )
  }
  const identity = parseReviewerIdentity(review.label)
  return (
    <>
      {identity.agent !== null ? <AgentMark agent={identity.agent} size={15} /> : null}
      <b className="pl-review-name">
        <InlineMarkdown text={identity.title} />
      </b>
      {identity.tag !== null ? <span className="pl-review-tag">{identity.tag}</span> : null}
    </>
  )
}

function FindingRow({ finding }: { finding: ReviewView["findings"][number] }) {
  const parsed = parseFindingAnswer(finding.answer)
  return (
    <li className="pl-finding-row" data-testid="finding">
      <FindingStanceIcon stance={parsed.stance} />
      <div className="pl-finding-body">
        <div className="pl-finding-top">
          <span className="pl-finding-what">
            <InlineMarkdown text={finding.what} />
          </span>
          <span className={`pl-finding-chip ${parsed.stance}`}>{parsed.chip}</span>
        </div>
        {finding.backing !== undefined ? (
          <BackingLine
            backing={finding.backing}
            answer={parsed.stance === "pending" ? "" : finding.answer}
          />
        ) : parsed.detail !== "" ? (
          <span className="pl-finding-detail">
            <InlineMarkdown text={parsed.detail} />
          </span>
        ) : null}
      </div>
    </li>
  )
}

/** Who read the Plan, how it ended, and each finding with the planner's answer. */
export function ReviewBlock({
  review,
  working = false,
  running = reviewRuns(review),
  expanded: startsOpen = false,
}: {
  review: ReviewView
  taskId?: string
  working?: boolean
  /** The review's own record, where the page has it; else what the document says. */
  running?: boolean
  /** The findings stand open from the start: the reader just asked for the review. */
  expanded?: boolean
}) {
  const [expanded, setExpanded] = useState(startsOpen)
  const count = review.findings.length
  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon
  const status = reviewStatusOf(review, working, running)

  return (
    <div className="pl-review" id="pl-reviewed" data-testid="reviewed-by">
      <div className="pl-review-h">
        <div className="pl-review-who">
          <ReviewerIdentity review={review} />
          <span
            className={`pl-review-pill ${status.tone}`}
            data-testid="review-status-pill"
            data-tone={status.tone}
          >
            {status.label}
          </span>
        </div>
        <div className="pl-review-acts">
          {count > 0 ? (
            <button
              type="button"
              className="q-link"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              <Chevron size={14} aria-hidden="true" />
              {expanded ? "Hide findings" : `Show ${count} ${count === 1 ? "finding" : "findings"}`}
            </button>
          ) : null}
          {/* The review's file is written when the review ends, however it ends. Until version 17: the design
              review 16.2 wrote has none. */}
          {!running && review.label !== "Design reviewed" ? (
            <button type="button" className="q-link" onClick={() => readIn("reviews/plan.md", "")}>
              Full review
            </button>
          ) : null}
        </div>
      </div>
      {expanded && count > 0 ? (
        <ul className="pl-findings-list" data-testid="review-findings">
          {review.findings.map((f) => (
            <FindingRow key={f.what} finding={f} />
          ))}
        </ul>
      ) : null}
    </div>
  )
}
