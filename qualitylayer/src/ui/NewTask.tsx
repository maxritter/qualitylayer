// New task: a dialog over a dimmed page, as the App Model draws it. What kind of work, the request with its
// files, and where the agent runs. In the App a fresh native agent session opens beside the task and every question and comment happens in the App.
// In the person's terminal they copy one prompt into any coding agent. An open terminal
// session keeps its own settings and conversation; neither way clears it or changes its model.

import { Dialog, DialogContent, DialogDescription } from "@/components/ui/dialog"
import { InfoHint } from "./kit/InfoHint.tsx"
import { NewTaskLaunchSection } from "./NewTaskLaunch.tsx"
import { NewTaskFooter, NewTaskHeader, RequestField } from "./NewTaskParts.tsx"
import { ReviewSource } from "./NewTaskReview.tsx"
import { EXISTING, KIND_ICONS, KINDS, REVIEW, STARTS, WHERE } from "./new-task-copy.tsx"
import { TicketCard } from "./new-task-link.tsx"
import { type NewTaskProps, useNewTaskModel } from "./new-task-model.ts"
import { LaunchAttachments } from "./run/LaunchAttachments.tsx"
import { Segmented } from "./Segmented.tsx"
import "./start-model.css"
import "./project-picker.css"

type NewTaskModel = ReturnType<typeof useNewTaskModel>

function NewTaskKindControls({ m }: { m: NewTaskModel }) {
  return (
    <div className="q-nt-kind">
      <Segmented
        size="md"
        label="New task: kind"
        value={m.taskKind}
        options={(["feature", "bugfix"] as const).map((id) => ({
          id,
          label: KINDS[id].label,
          icon: KIND_ICONS[id],
          disabled: m.starting || m.copying,
        }))}
        onChange={m.setKind}
      />
      <Segmented
        size="md"
        label="New task: how it starts"
        value={m.startMode}
        options={STARTS.map((option) => ({
          ...option,
          disabled: m.starting || m.copying,
        }))}
        onChange={m.setStartMode}
      />
      {m.existing ? (
        <p className="q-nt-hint">
          {EXISTING.line}
          <InfoHint text={EXISTING.hint} />
        </p>
      ) : null}
    </div>
  )
}

function NewTaskWhereSection({ m }: { m: NewTaskModel }) {
  return (
    <section className="q-nt-sec" aria-labelledby={m.whereId}>
      <div className="q-nt-where">
        <span className="q-nt-k" id={m.whereId}>
          Where the agent runs
        </span>
        <Segmented
          size="md"
          label="New task: where the agent runs"
          value={m.where}
          options={WHERE.map((option) => ({
            ...option,
            disabled: m.starting || m.copying || (option.id === "app" && m.appOff !== null),
          }))}
          onChange={m.setChosenWhere}
        />
      </div>
      {m.appOff !== null ? (
        <p className="q-nt-hint" role="status">
          {m.appOff}
        </p>
      ) : null}
    </section>
  )
}

// The dialog's title, screen-reader description and Start label for a review, a chat or a task.
const DIALOG_WORDS = {
  review: {
    title: REVIEW.title,
    description:
      "Name the pull request or branch to review, choose the project and agent, and start the review.",
  },
  chat: {
    title: "New chat",
    description:
      "Describe what you want to work on, choose the project and agent, and start a chat.",
  },
  task: {
    title: "New task",
    description:
      "Describe what you want to work on, choose the project and agent, and start a task.",
  },
}

function dialogWords(m: NewTaskModel) {
  if (m.kind === "review") return { ...DIALOG_WORDS.review, start: REVIEW.start }
  const words = m.chatCard ? DIALOG_WORDS.chat : DIALOG_WORDS.task
  if (m.kind === "chat") return { ...words, start: "Start chat" }
  return { ...words, start: m.existing ? "Start from this plan" : "Start planning" }
}

/** Under the request: a review's pull request or branch, or a task's ticket link. */
function RequestSource({ m }: { m: NewTaskModel }) {
  if (m.kind === "review") {
    const needsProject = m.inApp && (m.target === null || m.target.available === false)
    return <ReviewSource text={m.prompt} branch={m.shownBranch} needsProject={needsProject} />
  }
  if (m.kind === "chat" || m.existing) return null
  return <TicketCard ticket={m.ticket} />
}

export function NewTask(props: NewTaskProps) {
  const m = useNewTaskModel(props)
  const words = KINDS[m.kind]
  const dialog = dialogWords(m)
  return (
    // Esc, a press on the dimmed page and the close button all close it; a menu open inside closes first.
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        className="q-nt flex w-[600px] max-h-[calc(100dvh-3rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[600px]"
        overlayClassName="bg-black/35 supports-backdrop-filter:backdrop-blur-none"
        data-testid="new-task"
        data-agent={m.agent}
        finalFocus={() => !m.startedChat.current}
      >
        <NewTaskHeader
          kind={m.kind === "review" ? "review" : m.chatCard ? "chat" : "task"}
          title={dialog.title}
        />
        <DialogDescription className="sr-only">{dialog.description}</DialogDescription>
        <div className="q-nt-body">
          {m.chatCard ? null : <NewTaskKindControls m={m} />}
          <RequestField
            id={m.fieldId}
            label={m.existing ? EXISTING.ask : words.ask}
            value={m.prompt}
            placeholder={m.existing ? EXISTING.placeholder : words.placeholder}
            disabled={m.starting}
            onChange={m.onPrompt}
            onFiles={m.addFiles}
            onSubmit={() => {
              if (m.inApp) void m.start()
            }}
          />
          <RequestSource m={m} />
          <LaunchAttachments
            scope="New task"
            files={m.files}
            disabled={m.starting || m.copying || (m.inApp && !m.canStart)}
            onChange={(next) => {
              m.setFiles(next)
              m.setFileRevision((value) => value + 1)
            }}
          />
          <NewTaskWhereSection m={m} />
          <NewTaskLaunchSection props={props} m={m} />
          {m.problem ? (
            <p role="alert" className="q-run-error">
              {m.problem}
            </p>
          ) : null}
        </div>
        <NewTaskFooter
          emptyPrompt={!m.inApp && m.empty && m.kind !== "review"}
          startLabel={dialog.start}
          credits={m.credits}
          reason={m.reason}
          inApp={m.inApp}
          start={{ blocked: m.startBlocked, busy: m.starting, run: () => void m.start() }}
        />
      </DialogContent>
    </Dialog>
  )
}
