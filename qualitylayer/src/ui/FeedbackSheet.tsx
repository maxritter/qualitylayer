// Bugs and ideas: the person writes a title and what happened, sees the App and system details that
// go with it, and opens a prefilled GitHub issue in their browser. They submit it there; QualityLayer
// sends nothing itself. Screenshots are added on GitHub.

import {
  ArrowUpRightIcon,
  BugIcon,
  ChevronDownIcon,
  CpuIcon,
  EyeIcon,
  SparklesIcon,
} from "lucide-react"
import { useRef, useState } from "react"
import { Button, ButtonLink } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle, keepWhile } from "@/components/ui/dialog"
import { issueUrl } from "../core/feedback/issue.ts"
import { diagnosticRows } from "../core/feedback/words.ts"
import type { Api } from "./api.ts"
import { useQuery } from "./hooks.ts"
import { recentErrors } from "./report.ts"
import { Segmented } from "./Segmented.tsx"
import { type ReportUpdate, ReportUpdateNote } from "./Updates.tsx"
import "./public-feedback.css"

export type FeedbackStart = {
  kind: "bug" | "idea"
  /** The error a toast showed; the text opens with it written in. */
  error?: string
  /** The kind of page the person was on when they asked. */
  page?: string
}

const MAX_TITLE = 120
const MAX_DESCRIPTION = 5000

function Body({
  api,
  start,
  update,
  onClose,
  onDraft,
}: {
  api: Api
  start: FeedbackStart
  update: ReportUpdate | null
  onClose: () => void
  onDraft: (has: boolean) => void
}) {
  const [kind, setKind] = useState(start.kind)
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState(start.error ? `${start.error}\n\n` : "")
  const titleField = useRef<HTMLInputElement | null>(null)
  const details = useQuery(
    () =>
      api.feedbackPreview({
        ...(start.page !== undefined ? { page: start.page } : {}),
        errors: recentErrors(),
      }),
    [api, start.page],
  )
  const ready = title.trim() !== "" && description.trim() !== ""
  onDraft(title.trim() !== "" || description.trim() !== (start.error ?? ""))
  const url = issueUrl({
    kind,
    title,
    description,
    ...(details.data ? { diagnostics: details.data } : {}),
  })
  return (
    <>
      <header className="q-report-head">
        <div className="q-report-heading">
          <span className="q-report-heading-icon">
            {kind === "idea" ? <SparklesIcon size={18} /> : <BugIcon size={18} />}
          </span>
          <DialogTitle>Bugs and ideas</DialogTitle>
        </div>
        <p>
          Opens a public issue in{" "}
          <a
            href="https://github.com/maxritter/qualitylayer/issues"
            target="_blank"
            rel="noreferrer"
          >
            maxritter/qualitylayer
          </a>
          . Every issue is read; there is no promise when or whether it ships.
        </p>
      </header>
      <div className="q-report-body">
        {kind === "bug" && update !== null ? <ReportUpdateNote update={update} /> : null}
        <Segmented
          label="Kind of report"
          value={kind}
          onChange={setKind}
          options={[
            { id: "bug", label: "Report a bug", icon: <BugIcon /> },
            { id: "idea", label: "Suggest an improvement", icon: <SparklesIcon /> },
          ]}
        />
        <label className="q-report-field">
          Title
          <input
            ref={titleField}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={MAX_TITLE}
            placeholder={
              kind === "bug" ? "A short description of the problem" : "A short name for the idea"
            }
            data-testid="feedback-title"
          />
        </label>
        <label className="q-report-field">
          {kind === "bug" ? "What happened?" : "What would you like to improve?"}
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={5}
            maxLength={MAX_DESCRIPTION}
            placeholder={
              kind === "bug"
                ? "What you did, what happened and what you expected."
                : "What you want to do and how this would help."
            }
            data-testid="feedback-text"
          />
        </label>
        <div className="q-report-utilities">
          <p>
            <EyeIcon size={14} />
            Keep private information out. Add screenshots on GitHub.
          </p>
          <details>
            <summary>
              <CpuIcon size={14} />
              System details · included
              <ChevronDownIcon size={12} />
            </summary>
            {details.data ? (
              <dl data-testid="feedback-details">
                {diagnosticRows(details.data).map((row) => (
                  <div key={`${row.label}:${row.value}`} className="contents">
                    <dt>{row.label}</dt>
                    <dd>{row.value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p>{details.error !== null ? "The details could not be read." : "Reading…"}</p>
            )}
          </details>
        </div>
      </div>
      <footer className="q-report-foot">
        <span />
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        {ready ? (
          <ButtonLink
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onClose}
            data-testid="feedback-open-issue"
          >
            <ArrowUpRightIcon size={14} />
            Open issue on GitHub
          </ButtonLink>
        ) : (
          <Button disabled data-testid="feedback-open-issue">
            <ArrowUpRightIcon size={14} />
            Open issue on GitHub
          </Button>
        )}
      </footer>
    </>
  )
}

export function FeedbackSheet({
  api,
  open,
  onOpenChange,
  start = { kind: "bug" },
  update = null,
}: {
  api: Api
  open: boolean
  onOpenChange: (open: boolean) => void
  start?: FeedbackStart
  /** A newer version is ready: a bug report says so before its form. */
  update?: ReportUpdate | null
}) {
  // What the person wrote must not go with a stray click or Escape; Cancel still closes.
  const draft = useRef(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => keepWhile(draft.current, next, details, onOpenChange)}
    >
      <DialogContent
        className="q-public-feedback"
        showCloseButton={false}
        aria-describedby={undefined}
        finalFocus={() =>
          document.querySelector<HTMLElement>('[data-testid="feedback-button"]') ?? true
        }
        data-testid="feedback-sheet"
      >
        {open ? (
          <Body
            api={api}
            start={start}
            update={update}
            onClose={() => onOpenChange(false)}
            onDraft={(has) => {
              draft.current = has
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
