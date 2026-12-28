import { ChevronRightIcon } from "lucide-react"
import { useRef, useState } from "react"
import type { Need } from "../../core/need/need.ts"
import type { AnsweredQuestion, Question } from "../../core/task/question.ts"
import { Button } from "../components/ui/button.tsx"
import { OutsideDecide } from "../OutsideDecide.tsx"
import { InlineMarkdown } from "../reader/DocReader.tsx"
import { NeedCard } from "./NeedCard.tsx"
import { useNeedReveal } from "./need-reveal.ts"
import "./owner-requests.css"

type RequestRow = {
  need: Need
  asking: Question | null
  saved: AnsweredQuestion | undefined
}

function buildRequestRows(
  needs: readonly Need[],
  question: Question | null,
  answered: readonly AnsweredQuestion[],
): RequestRow[] {
  return needs
    .filter((need) => need.state !== "resolved")
    .map((need) => {
      const revision = need.reopened?.at ?? need.opened
      const request = question?.ownerRequest
      const asking = request?.need === need.for && request.since === revision ? question : null
      const saved = answered.findLast(
        (answer) =>
          answer.ownerRequest?.need === need.for &&
          answer.ownerRequest.since === revision &&
          !answer.reopened,
      )
      return { need, asking, saved }
    })
}

function isEvidenceRequest({ need, asking, saved }: RequestRow) {
  return (
    asking?.ownerRequest?.kind === "evidence" ||
    saved?.ownerRequest?.kind === "evidence" ||
    need.kind === "login"
  )
}

function requestButtonLabel(row: RequestRow, evidence: boolean) {
  if (row.saved) return evidence ? "View evidence" : "View decision"
  if (row.asking?.ownerRequest?.kind === "budget") return "Open decision"
  return evidence ? "Open evidence request" : "Open request"
}

function requestMetaStatus({ need, asking, saved }: RequestRow, evidence: boolean) {
  if (saved || need.state === "set") return "Answer saved"
  if (evidence) return "Evidence needed"
  return asking || need.kind === "permission" ? "Decision needed" : "Setup needed"
}

function focusQuestionHeading(questionId: string) {
  const heading = document.querySelector<HTMLElement>(
    `[data-question-id="${CSS.escape(questionId)}"] h2`,
  )
  if (!heading) return false
  heading.scrollIntoView({ block: "nearest" })
  heading.focus({ preventScroll: true })
  return true
}

function OwnerRequestDetail({
  need,
  asking,
  saved,
  evidence,
  building,
  agent,
  onSet,
  there = false,
}: {
  need: Need
  asking: boolean
  saved: AnsweredQuestion | undefined
  evidence: boolean
  building: boolean
  agent: string
  onSet: (id: string, note: string) => Promise<boolean>
  /** The agent asks for it in its own window now: it is answered there. */
  there?: boolean
}) {
  if (saved) {
    return (
      <p role="status">
        <b>Answer saved.</b> {saved.choice} The affected checks remain unverified.
      </p>
    )
  }
  if (need.kind === "permission") {
    return <p>The current request is unverified. A spending decision needs an explicit question.</p>
  }
  if (there && asking) return <OutsideDecide move="Answer" agent={agent} />
  return (
    <NeedCard
      need={need}
      agent={agent}
      taskTitle={null}
      last={false}
      compact
      review={!building}
      evidence={evidence}
      onSet={(note) => onSet(need.for, note)}
    />
  )
}

function OwnerRequestItem({
  row,
  open,
  detailsRef,
  building,
  agent,
  onToggle,
  onSet,
  there = false,
}: {
  row: RequestRow
  open: boolean
  detailsRef: React.RefObject<HTMLDivElement | null>
  building: boolean
  agent: string
  onToggle: (id: string, open: boolean) => void
  onSet: (id: string, note: string) => Promise<boolean>
  /** The agent asks for it in its own window now: it is answered there. */
  there?: boolean
}) {
  const { need, asking, saved } = row
  const evidence = isEvidenceRequest(row)
  // The opened card says why itself.
  const why = open && !saved && need.kind !== "permission" ? "" : need.why
  const handleClick = () => {
    if (asking && !saved && focusQuestionHeading(asking.id)) return
    onToggle(need.for, !open)
  }
  return (
    <li>
      <div className="q-owner-request-row">
        <div>
          <span className="q-owner-request-meta">
            {need.for} · {requestMetaStatus(row, evidence)}
          </span>
          <h3>{need.what}</h3>
          {why ? (
            <p>
              <InlineMarkdown text={why} />
            </p>
          ) : null}
        </div>
        <Button
          size="sm"
          variant="outline"
          type="button"
          aria-expanded={open}
          onClick={handleClick}
        >
          {requestButtonLabel(row, evidence)}
          <ChevronRightIcon aria-hidden="true" />
        </Button>
      </div>
      {open ? (
        <div className="q-owner-request-detail" ref={detailsRef} tabIndex={-1}>
          <OwnerRequestDetail
            need={need}
            asking={asking !== undefined && asking !== null}
            saved={saved}
            evidence={evidence}
            building={building}
            agent={agent}
            onSet={onSet}
            there={there}
          />
        </div>
      ) : null}
    </li>
  )
}

export function OwnerRequests({
  taskId,
  building = false,
  needs,
  question,
  answered,
  agent,
  onSet,
  there = false,
}: {
  taskId: string
  /** The build goes on without them; at Verify what they hold up stays unverified. */
  building?: boolean
  needs: readonly Need[]
  question: Question | null
  answered: readonly AnsweredQuestion[]
  agent: string
  onSet: (id: string, note: string) => Promise<boolean>
  /** The agent asks for it in its own window now: it is answered there. */
  there?: boolean
}) {
  const [expanded, setExpanded] = useState<string | null>(null)
  const details = useRef<HTMLDivElement | null>(null)
  const rows = buildRequestRows(needs, question, answered)
  const open = rows.filter(({ need, saved }) => need.state === "open" && !saved)
  const handleToggle = (id: string, nextOpen: boolean) => {
    setExpanded(nextOpen ? id : null)
    if (nextOpen) requestAnimationFrame(() => details.current?.focus())
  }
  useNeedReveal(taskId, () => {
    if (open[0]) handleToggle(open[0].need.for, true)
  })
  if (!rows.length) return null
  return (
    <section className="q-owner-requests" aria-label="Owner requests" data-testid="owner-requests">
      <div className="q-owner-requests-head">
        <h2>Owner requests</h2>
        <span>{open.length} open</span>
      </div>
      <ul>
        {rows.map((row) => (
          <OwnerRequestItem
            key={row.need.for}
            row={row}
            open={expanded === row.need.for}
            detailsRef={details}
            building={building}
            agent={agent}
            onToggle={handleToggle}
            onSet={onSet}
            there={there}
          />
        ))}
      </ul>
    </section>
  )
}
