// New task: a dialog over a dimmed page, as the App Model draws it. The request leads, in one card with
// the kind of work, how it starts and its files; the rows under it say in which project and how. In the App a
// fresh native agent session opens beside the task and every question and comment happens in the App.
// In the person's terminal they copy one prompt into any coding agent. An open terminal
// session keeps its own settings and conversation; neither way clears it or changes its model.

import { Dialog, DialogContent, DialogDescription } from "@/components/ui/dialog"
import { Disclosure } from "./kit/Fold.tsx"
import { InfoHint } from "./kit/InfoHint.tsx"
import { NewTaskArtifact } from "./NewTaskArtifact.tsx"
import { NewTaskLaunchSection } from "./NewTaskLaunch.tsx"
import { NewTaskFooter, NewTaskHeader, RequestField } from "./NewTaskParts.tsx"
import { ReviewSource } from "./NewTaskReview.tsx"
import { EXISTING, KIND_ICONS, KINDS, REVIEW, STARTS } from "./new-task-copy.tsx"
import { TicketCard } from "./new-task-link.tsx"
import { type NewTaskProps, useNewTaskModel } from "./new-task-model.ts"
import { LaunchAttachments } from "./run/LaunchAttachments.tsx"
import { Segmented } from "./Segmented.tsx"
import { MarkdownPreview } from "./shell/MarkdownPreview.tsx"
import "./start-model.css"
import "./project-picker.css"

type NewTaskModel = ReturnType<typeof useNewTaskModel>

function NewTaskKindControls({ m }: { m: NewTaskModel }) {
  const busy = m.starting || m.copying
  return (
    <>
      <Segmented
        size="md"
        label="New task: kind"
        value={m.kind === "bugfix" ? "bugfix" : "feature"}
        options={(["feature", "bugfix"] as const).map((id) => ({
          id,
          label: KINDS[id].label,
          icon: KIND_ICONS[id],
          disabled: busy || (m.onlyKind !== undefined && m.onlyKind !== id),
        }))}
        onChange={m.setKind}
      />
      <Segmented
        size="md"
        label="New task: how it starts"
        value={m.startMode}
        options={STARTS.map((option) => ({ ...option, disabled: busy }))}
        onChange={m.setStartMode}
      />
      {m.existing && !m.pasted && !m.planFile ? (
        <NewTaskArtifact
          key={m.target?.path}
          project={m.target?.project.id}
          disabled={busy || (m.inApp && !m.canStart)}
          onError={m.setProblem}
          onPick={(file) => m.addFiles([file])}
        />
      ) : null}
    </>
  )
}

// The dialog's title, screen-reader description and Start label for a review, a chat or a task.
const DIALOG_WORDS = {
  review: {
    title: REVIEW.title,
    description:
      "Enter a pull request link or number, or leave the field empty to review the current branch.",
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

function placeholderOf(m: NewTaskModel): string {
  if (m.existing) return EXISTING.placeholder
  return m.reviewFactory && m.inApp ? REVIEW.factoryPlaceholder : KINDS[m.kind].placeholder
}

/** Under the request: a review's pull request or branch, an existing plan's preview, or a task's ticket link. */
function RequestSource({ m }: { m: NewTaskModel }) {
  if (m.kind === "review") {
    const needsProject = m.inApp && (m.target === null || m.target.available === false)
    return (
      <ReviewSource
        text={m.prompt}
        branch={m.shownBranch}
        needsProject={needsProject}
        pullRequestOnly={m.inApp && m.needsPullRequest}
      />
    )
  }
  if (m.kind === "chat") return null
  if (!m.existing) return <TicketCard ticket={m.ticket} />
  return (
    <>
      <p className="q-nt-hint">
        {EXISTING.line}
        <InfoHint text={EXISTING.hint} />
      </p>
      {m.prompt.trim() ? (
        <Disclosure head="Preview plan" summaryProps={{ className: "q-link cursor-pointer" }}>
          <MarkdownPreview text={m.prompt} />
        </Disclosure>
      ) : null}
    </>
  )
}

export function NewTask(props: NewTaskProps) {
  const m = useNewTaskModel(props)
  const words = KINDS[m.kind]
  const dialog = dialogWords(m)
  return (
    // Esc, a press on the dimmed page and the close button all close it; a menu open inside closes first.
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        className={`q-nt top-[6vh] flex max-h-[88vh] translate-y-0 flex-col gap-0 overflow-hidden p-0 ${m.existing ? "w-[820px] sm:max-w-[820px]" : "w-[720px] sm:max-w-[720px]"}`}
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
        <div className="q-nt-body" data-existing={m.existing || undefined}>
          <RequestField
            id={m.fieldId}
            label={m.existing ? EXISTING.ask : words.ask}
            value={m.prompt}
            placeholder={placeholderOf(m)}
            disabled={m.starting}
            onChange={m.onPrompt}
            onFiles={m.addFiles}
            onSubmit={() => {
              if (m.inApp) void m.start()
            }}
          >
            <LaunchAttachments
              scope="New task"
              plan={m.existing}
              files={m.files}
              disabled={m.starting || m.copying || (m.inApp && !m.canStart)}
              onChange={(next) => {
                m.setFiles(next)
                m.setFileRevision((value) => value + 1)
              }}
              lead={m.chatCard ? null : <NewTaskKindControls m={m} />}
            />
          </RequestField>
          <RequestSource m={m} />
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
