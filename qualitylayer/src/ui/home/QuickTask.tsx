// New task, open on Home (App Model: home-quiet.html). It is the card's own state and its own controls:
// the request, the project, the agent, attachments and Start, with three factories to start with one
// press. What fewer tasks need (branch, extra planners, permissions, an existing plan) stays in the full
// card, which opens with the same request.
import { PencilLineIcon, SlidersHorizontalIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { RequestField } from "../NewTaskParts.tsx"
import { ReviewSource } from "../NewTaskReview.tsx"
import type { NewTaskCard } from "../new-task-card.ts"
import { KINDS, REVIEW, SHARED } from "../new-task-copy.tsx"
import { TicketCard } from "../new-task-link.tsx"
import { pageWords } from "../new-task-page-words.ts"
import { FilledPage, SharedNotes } from "../new-task-shared.tsx"
import { ProjectFolderSelect } from "../ProjectFolderSelect.tsx"
import { AgentLaunchFields } from "../run/AgentLaunchFields.tsx"
import { LaunchAttachments } from "../run/LaunchAttachments.tsx"
import { Hint } from "../sidebar/Hint.tsx"
import { QuickStarts } from "./QuickStarts.tsx"
import { AT_REST, NONE_KNOWN, type QuickTaskOptions, useQuickTask } from "./quick-task-model.ts"
import "../start-model.css"
import "../project-picker.css"
import "./quick-task.css"

type Props = Pick<QuickTaskOptions, "card" | "project" | "agent"> & {
  /** Opens the full card with what is typed so far. */
  onFull: (button: HTMLElement) => void
  /** The agents' sign-in is still read: Start waits for it. */
  checking?: boolean
}

type Model = ReturnType<typeof useQuickTask>["m"]

/** What the field asks for: what somebody shared is filled in already. */
function words({ kind, shared }: Model, review: boolean) {
  if (shared) {
    const { ask, placeholder } = pageWords(shared.preview)
    return { label: ask, placeholder }
  }
  const { ask, placeholder } = KINDS[kind]
  return { label: ask, placeholder: review ? REVIEW.factoryPlaceholder : placeholder }
}

/** What the request turned out to name, and what went wrong. */
function Notes({
  m,
  review,
  onOpenShared,
}: {
  m: Model
  review: boolean
  onOpenShared: NewTaskCard["onOpenShared"]
}) {
  return (
    <>
      {review || m.shared ? null : <TicketCard ticket={m.ticket} />}
      {m.shared && m.existing ? <p className="q-nt-hint">{SHARED.line}</p> : null}
      <SharedNotes m={m} onOpen={onOpenShared} />
      {review && m.prompt.trim() ? (
        <ReviewSource
          text={m.prompt}
          branch={m.shownBranch}
          needsProject={m.target === null}
          pullRequestOnly
        />
      ) : null}
      {m.problem ? (
        <p role="alert" className="q-run-error">
          {m.problem}
        </p>
      ) : null}
    </>
  )
}

function Card({
  card,
  project,
  onFull,
  agent,
  checking,
  review,
  onKind,
  opening,
  known,
  onKnown,
  slim,
}: QuickTaskOptions & Pick<Props, "onFull"> & { slim: boolean }) {
  const { m, targets, start, starts, choose } = useQuickTask({
    ...{ card, project, agent, checking, review, onKind, opening, known, onKnown },
  })
  const busy = m.starting
  return (
    <>
      <div className="hp-composer q-nt" data-testid="quick-task" data-agent={m.agent}>
        <FilledPage m={m} />
        <RequestField
          id={m.fieldId}
          {...words(m, review)}
          value={m.prompt}
          disabled={busy}
          focused={opening.focused}
          rows={2}
          onChange={m.onPrompt}
          onFiles={m.addFiles}
          onSubmit={() => {
            if (!checking) void m.start()
          }}
        >
          <div className="hp-picks">
            <ProjectFolderSelect
              label="Project"
              value={m.target}
              options={targets}
              onChange={m.chooseTarget}
              disabled={busy}
            />
            <AgentLaunchFields
              scope="Home"
              modelRole={review ? undefined : "Planner"}
              installed={card.installed}
              supported={m.supported}
              disabled={busy}
              location={false}
              nativeOnly
              value={{
                agent: m.agent,
                model: m.values.model,
                effort: m.values.effort,
                runWhere: "app",
              }}
              onChange={m.changeAgent}
            />
          </div>
          <div className="hp-foot">
            <LaunchAttachments
              scope="Home"
              files={m.files}
              {...(review ? {} : { onPick: m.addFiles })}
              disabled={busy}
              onChange={(next) => {
                m.setFiles(next)
                m.setFileRevision((value) => value + 1)
              }}
              lead={
                review ? null : (
                  <Hint label="All options" side="bottom">
                    <button
                      type="button"
                      className="q-btn icon"
                      aria-label="All options"
                      disabled={busy}
                      onClick={(event) => {
                        // The full card opens in the project shown here.
                        if (m.target) card.onTarget?.(m.target)
                        onFull(event.currentTarget)
                      }}
                    >
                      <SlidersHorizontalIcon size={14} aria-hidden="true" />
                    </button>
                  </Hint>
                )
              }
            />
            <button
              type="button"
              className="q-btn primary"
              disabled={m.startBlocked || checking}
              aria-busy={busy || checking || undefined}
              title={m.reason ?? undefined}
              onClick={() => void m.start()}
            >
              {start}
            </button>
          </div>
        </RequestField>
        <Notes m={m} review={review} onOpenShared={card.onOpenShared} />
      </div>
      {slim ? null : <QuickStarts {...starts} disabled={busy} onChange={choose} />}
    </>
  )
}

/**
 * `slim` while an agent works: one line, and a press or a request already begun opens the card. `held`
 * while the full card is open: it holds the request then, and this one keeps its place.
 */
export function QuickTask({
  slim = false,
  held = false,
  onFull,
  checking = false,
  ...props
}: Props & { slim?: boolean; held?: boolean }) {
  const [review, setReview] = useState(false)
  const [open, setOpen] = useState(false)
  const [opening, setOpening] = useState(AT_REST)
  const [known, setKnown] = useState(NONE_KNOWN)
  // Drawn once with it; a later card starts at rest again.
  useEffect(() => {
    if (!held && opening !== AT_REST) setOpening(AT_REST)
  }, [held, opening])
  const line = slim && !open && props.card.prompt.trim() === ""
  if (held) return <QuickTaskWaiting slim={line} />
  if (line)
    return (
      <button
        type="button"
        className="hp-slim"
        onClick={() => {
          setOpen(true)
          setOpening({ focused: true })
        }}
      >
        <PencilLineIcon size={15} aria-hidden="true" />
        {KINDS.feature.ask}
      </button>
    )
  return (
    <section className="hp-begin" aria-label="New task">
      <Card
        key={review ? "review" : "task"}
        {...props}
        checking={checking}
        review={review}
        onKind={(next, factory) => {
          setReview(next)
          setOpening({ focused: true, factory })
        }}
        onFull={(button) => {
          // The focus comes back to the request: the pressed button is drawn anew.
          setOpening({ focused: true })
          onFull(button)
        }}
        opening={opening}
        known={known}
        onKnown={setKnown}
        slim={slim}
      />
    </section>
  )
}

/** The card's place while what it needs is read, so nothing below it moves. */
export function QuickTaskWaiting({ slim = false }: { slim?: boolean }) {
  return <div className="hp-wait" data-slim={slim || undefined} aria-hidden="true" />
}
