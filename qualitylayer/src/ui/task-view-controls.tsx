import type { ReactNode } from "react"
import type { Item, ItemAnswer } from "../core/items.ts"
import { chooseWindowView } from "./agent-window/conversation/view-choice.ts"
import type { useTerminalLayout } from "./agent-window/layout.tsx"
import type { Api, TaskDetail } from "./api.ts"
import { useApprovedThere } from "./asked-there.ts"
import type { ClipboardCopy } from "./clipboard.ts"
import { FocusQuestion, type useFocus, type useQuestionCard } from "./FocusQuestion.tsx"
import { agentName } from "./focus-question-model.ts"
import { NeedsYou } from "./kit/NeedsYou.tsx"
import { autonomous, fileOf, reviewGate } from "./model.ts"
import { OutsideDecide } from "./OutsideDecide.tsx"
import { StartupPromptCard } from "./run/StartupPromptCard.tsx"
import type { RunWindow } from "./run-context.tsx"
import { StepActions } from "./StepActions.tsx"
import type { SidebarTab } from "./sidebar/RightSidebar.tsx"
import { NeedCard, NeedReceipt } from "./status/NeedCard.tsx"
import type { questionActionsFor } from "./task-view/question-actions.ts"
import type { useTaskApproval } from "./task-view/useTaskApproval.ts"
import type { DerivedTaskViewState } from "./task-view-derived.ts"

function canShowFocusCard(
  task: TaskDetail,
  turnLayoutReady: boolean,
  focus: ReturnType<typeof useFocus>,
  derived: DerivedTaskViewState,
): boolean {
  if (turnLayoutReady || focus === null || derived.unopened !== undefined) return false
  if (focus.kind === "answered" && focus.last.via === "app") return false
  if (focus.kind === "approved") return true
  return !autonomous(task) && !derived.viewedAgents
}

function buildNeedsYouCopy(derived: DerivedTaskViewState) {
  const empty =
    derived.viewed === "verify"
      ? "Nothing needs a closer look; read the change and approve."
      : derived.viewed === "plan"
        ? "Nothing needs a closer look; read the Plan and approve."
        : "Nothing needs a closer look; read it and approve."
  const side =
    derived.viewed === "plan" && derived.hasOpenItems
      ? derived.revisionRound
        ? "the rest of your first review still stands"
        : "you can also give feedback anywhere in the Plan"
      : undefined
  return { empty, side }
}

function TaskNeedsList({
  task,
  compact,
  derived,
  setNeed,
}: {
  task: TaskDetail
  compact: boolean
  derived: DerivedTaskViewState
  setNeed: (forTask: string, note: string) => Promise<boolean>
}) {
  const taskTitleOf = (id: string) =>
    task.slices.flatMap((s) => s.tasks).find((t) => t.id.toUpperCase() === id.toUpperCase())
      ?.title ?? null
  const lastBeforeVerify = (id: string) =>
    task.slices.every((s) =>
      s.tasks.every((t) => t.checked || t.id.toUpperCase() === id.toUpperCase()),
    )
  return (
    <div className="q-body pb-0 grid gap-3" data-testid="needs">
      {derived.foundNeeds.map((n) => (
        <NeedReceipt key={`${n.for}-found`} need={n} agent={derived.agent.name} />
      ))}
      {derived.openNeedsHere.map((n) => (
        <NeedCard
          key={n.for}
          need={n}
          agent={derived.agent.name}
          taskTitle={taskTitleOf(n.for)}
          last={lastBeforeVerify(n.for)}
          compact={compact}
          review={derived.viewed === "verify"}
          onSet={(note) => setNeed(n.for, note)}
        />
      ))}
    </div>
  )
}

function resolveStepNeedsItems(task: TaskDetail, derived: DerivedTaskViewState) {
  if (!derived.revisionRound) return derived.stepItems
  const opened = reviewGate(task)?.opened ?? 1
  return derived.stepItems.map((i) =>
    i.state === "settled" && i.settledAt === undefined ? { ...i, settledAt: opened } : i,
  )
}

function StartupPromptSlot({
  startupRun,
  startupAgent,
  railOpen,
  terminalLayout,
  showSidebar,
}: {
  startupRun: RunWindow | undefined
  startupAgent: string
  railOpen: boolean
  terminalLayout: ReturnType<typeof useTerminalLayout>
  showSidebar: (tab: SidebarTab | "comments") => void
}) {
  if (startupRun?.startupPrompt === undefined || (railOpen && terminalLayout?.panel === "terminal"))
    return null
  return (
    <div className="q-body pb-0" data-testid="startup-prompt-slot">
      <StartupPromptCard
        agent={startupAgent}
        kind={startupRun.startupPrompt}
        onOpen={() => {
          chooseWindowView(startupRun.id, "terminal")
          showSidebar("files")
          terminalLayout?.setPanel("terminal")
        }}
      />
    </div>
  )
}

type StepControls = Parameters<typeof TaskStepControls>[0]

/** The step's own buttons, or where its approval is decided when the agent asks for it itself. */
function StepDecision({
  task,
  derived,
  readsPlanReview,
  busy,
  answers,
  decide,
  onDiff,
  showSidebar,
  open,
  onCopy,
}: StepControls) {
  const approvedThere = useApprovedThere(task)
  if (approvedThere && derived.step.primary?.kind === "approve")
    return <OutsideDecide move="Approve" agent={agentName(task, undefined)} />
  return (
    <StepActions
      {...(readsPlanReview ? { backToPlan: () => open(fileOf(task, "plan")) } : {})}
      step={derived.step}
      busy={busy}
      items={derived.elsewhere !== undefined ? undefined : derived.stepItems}
      answers={answers}
      onApprove={() => void decide("approved")}
      onChanges={() => void decide("changes")}
      elsewhere={derived.elsewhere}
      onDiff={onDiff}
      onComment={() => showSidebar("comments")}
      onOpen={open}
      onCopy={onCopy}
    />
  )
}

export function TaskStepControls(opts: {
  task: TaskDetail
  view: string
  theme: string
  api: Api
  compact: boolean
  turnLayoutReady: boolean
  readsPlanReview: boolean
  derived: DerivedTaskViewState
  answers: Record<string, ItemAnswer>
  answer: (item: Item, given: ItemAnswer | null) => void
  renderMedia: (item: Item) => ReactNode
  busy: boolean
  decide: ReturnType<typeof useTaskApproval>["decide"]
  onDiff: () => void
  showSidebar: (tab: SidebarTab | "comments") => void
  open: (next: string) => void
  openDoc: (doc: string, heading?: string) => void
  onCopy: ClipboardCopy
  setNeed: (forTask: string, note: string) => Promise<boolean>
  focus: ReturnType<typeof useFocus>
  card: ReturnType<typeof useQuestionCard>
  questionActions: ReturnType<typeof questionActionsFor>
  startupRun: RunWindow | undefined
  startupAgent: string
  railOpen: boolean
  terminalLayout: ReturnType<typeof useTerminalLayout>
}) {
  const {
    task,
    view,
    theme,
    api,
    compact,
    turnLayoutReady,
    derived,
    answers,
    answer,
    renderMedia,
    showSidebar,
    open,
    openDoc,
    setNeed,
    focus,
    card,
    questionActions,
    startupRun,
    startupAgent,
    railOpen,
    terminalLayout,
  } = opts
  const showNeedsList =
    derived.showNeeds && !turnLayoutReady && !autonomous(task) && !derived.viewedAgents
  const { empty, side } = buildNeedsYouCopy(derived)
  const needsItems = resolveStepNeedsItems(task, derived)
  return (
    <>
      {showNeedsList ? (
        <TaskNeedsList task={task} compact={compact} derived={derived} setNeed={setNeed} />
      ) : null}
      {derived.showStepActions ? <StepDecision {...opts} /> : null}
      {focus !== null && canShowFocusCard(task, turnLayoutReady, focus, derived) ? (
        <FocusQuestion
          key={focus.kind === "asking" ? focus.question.id : focus.kind}
          task={task}
          focus={focus}
          doc={view}
          theme={theme}
          cardRef={card.ref}
          onOpenDoc={openDoc}
          actions={questionActions}
          artifactTask={{ id: task.id, api }}
          onOpenArtifact={open}
          {...(derived.step.fact !== undefined ? { fact: derived.step.fact } : {})}
        />
      ) : null}
      {derived.showItems && !turnLayoutReady ? (
        <div className="q-body pb-0" data-testid="step-items">
          <NeedsYou
            items={needsItems}
            answers={answers}
            onAnswer={answer}
            renderMedia={renderMedia}
            keepSettled={derived.viewed === "verify"}
            {...(derived.settledLine !== undefined ? { settledLine: derived.settledLine } : {})}
            empty={empty}
            side={side}
          />
        </div>
      ) : null}
      <StartupPromptSlot
        startupRun={startupRun}
        startupAgent={startupAgent}
        railOpen={railOpen}
        terminalLayout={terminalLayout}
        showSidebar={showSidebar}
      />
    </>
  )
}
