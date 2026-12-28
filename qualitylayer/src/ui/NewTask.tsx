// New task: a dialog over a dimmed page, as the App Model draws it. The request leads, in one card with
// the kind of work, how it starts and its files; the rows under it say in which project and how. In the App a
// fresh native agent session opens beside the task and every question and comment happens in the App.
// In the person's terminal they copy one prompt into any coding agent. An open terminal
// session keeps its own settings and conversation; neither way clears it or changes its model.

import { ArrowLeftIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription } from "@/components/ui/dialog"
import { Disclosure } from "./kit/Fold.tsx"
import { InfoHint } from "./kit/InfoHint.tsx"
import { NewTaskArtifact } from "./NewTaskArtifact.tsx"
import { NewTaskLaunchSection } from "./NewTaskLaunch.tsx"
import { NewTaskFooter, NewTaskHeader, RequestField } from "./NewTaskParts.tsx"
import { ReviewSource } from "./NewTaskReview.tsx"
import { EXISTING, KIND_ICONS, KINDS, REVIEW, SHARED, STARTS } from "./new-task-copy.tsx"
import { TicketCard } from "./new-task-link.tsx"
import { type NewTaskProps, useNewTaskModel } from "./new-task-model.ts"
import { pageWords } from "./new-task-page-words.ts"
import { FilledPage, SharedNotes } from "./new-task-shared.tsx"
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
      {m.shared ? null : (
        <Segmented
          size="md"
          label="New task: how it starts"
          value={m.startMode}
          options={STARTS.map((option) => ({ ...option, disabled: busy }))}
          onChange={m.setStartMode}
        />
      )}
      {m.existing && !m.pasted && !m.planFile && !m.shared ? (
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

/** The words around an existing plan: the person's own, or one somebody shared. */
const planWords = (m: NewTaskModel) => (m.shared ? SHARED : EXISTING)

function askOf(m: NewTaskModel): string {
  if (m.shared) return pageWords(m.shared.preview).ask
  return m.existing ? EXISTING.ask : KINDS[m.kind].ask
}

function placeholderOf(m: NewTaskModel): string {
  if (m.shared) return pageWords(m.shared.preview).placeholder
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
  if (!m.existing) return m.shared ? null : <TicketCard ticket={m.ticket} />
  return (
    <>
      <p className="q-nt-hint">
        {planWords(m).line}
        <InfoHint text={planWords(m).hint} />
      </p>
      {m.pasted && m.pastedShared.reading.at === "none" ? (
        <Disclosure head="Preview plan" summaryProps={{ className: "q-link cursor-pointer" }}>
          <MarkdownPreview text={m.prompt} />
        </Disclosure>
      ) : null}
    </>
  )
}

/** The way back to Open shared: the page stays read, and the words and files stay on this card. */
function BackToShared({ props, m }: { props: NewTaskProps; m: NewTaskModel }) {
  const page = m.shared ?? props.initialShared
  const { onBackToShared } = props
  if (!page || !onBackToShared) return null
  return (
    <Button
      variant="ghost"
      size="sm"
      className="q-nt-back"
      title="Back to Open shared. Your words and files stay."
      disabled={m.starting}
      onClick={() => onBackToShared(page, m.target)}
    >
      <ArrowLeftIcon aria-hidden="true" />
      Open shared
    </Button>
  )
}

/** The lines a card gives an empty field: a page that is filled in is most of the request. */
function rowsOf(m: NewTaskModel): number {
  if (m.shared === null) return 3
  return m.existing ? 1 : 2
}

export function NewTask(props: NewTaskProps) {
  const m = useNewTaskModel(props)
  const dialog = dialogWords(m)
  return (
    // Esc, a press on the dimmed page and the close button all close it; a menu open inside closes first.
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        className={`q-nt top-[6vh] flex max-h-[88vh] translate-y-0 flex-col gap-0 overflow-hidden p-0 ${m.existing ? "w-[820px] sm:max-w-[820px]" : "w-[720px] sm:max-w-[720px]"}`}
        overlayClassName="bg-black/35 supports-backdrop-filter:backdrop-blur-none"
        data-testid="new-task"
        data-agent={m.agent}
        initialFocus={() => document.getElementById(m.fieldId) ?? true}
        finalFocus={() => !m.startedChat.current}
      >
        <NewTaskHeader
          kind={m.kind === "review" ? "review" : m.chatCard ? "chat" : "task"}
          title={dialog.title}
          back={<BackToShared props={props} m={m} />}
        />
        <DialogDescription className="sr-only">{dialog.description}</DialogDescription>
        <div className="q-nt-body" data-existing={(m.existing && !m.shared) || undefined}>
          <FilledPage m={m} />
          <RequestField
            id={m.fieldId}
            label={askOf(m)}
            value={m.prompt}
            placeholder={placeholderOf(m)}
            rows={rowsOf(m)}
            disabled={m.starting}
            onChange={m.onPrompt}
            onFiles={m.addFiles}
            onSubmit={() => {
              if (m.inApp) void m.start()
            }}
          >
            <LaunchAttachments
              scope="New task"
              {...(m.chatCard ? {} : { onPick: m.addFiles })}
              files={m.files}
              disabled={m.starting || m.copying || (m.inApp && !m.canStart)}
              onChange={(next) => {
                m.setFiles(next)
                m.setFileRevision((value) => value + 1)
              }}
              lead={m.chatCard ? null : <NewTaskKindControls m={m} />}
            />
          </RequestField>
          <SharedNotes m={m} onOpen={props.onBackToShared ? undefined : props.onOpenShared} />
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
