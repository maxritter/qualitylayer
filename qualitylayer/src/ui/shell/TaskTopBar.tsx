// The two rows above every page of a task. The first is the task and what is done with it: its name, what it
// asks or what is known, the decision, and what can be done with the open page. The second is where the
// person is: every step by its name, the code, the steps' files. The page adds its facts and tools itself
// (bar-slots.tsx).

import { ArrowLeftIcon, FactoryIcon } from "lucide-react"
import { type ReactNode, useCallback } from "react"
import { NAMES } from "../../core/docs/names.ts"
import { flowStepOf } from "../../core/flow.ts"
import { useTerminalLayout } from "../agent-window/layout.tsx"
import { useApprovedThere, useAskedThere } from "../asked-there.ts"
import { type TaskCards, useTaskCards } from "../board/use-task-card.ts"
import { stepFileOf } from "../docs/StepFiles.tsx"
import { agentName } from "../focus-question-model.ts"
import { useNow } from "../hooks.ts"
import { parseRoute } from "../hooks-route.ts"
import { MainShortcutWaits } from "../kit/StepLine.tsx"
import { viewedStep } from "../model.ts"
import { OutsideDecide } from "../OutsideDecide.tsx"
import { approvesOutside } from "../outside.ts"
import { closeCode, openReviewWorkspace, useCodeOpen } from "../review-workspace/open.ts"
import { useTaskCode } from "../review-workspace/useTaskCode.ts"
import { useProjectFacts } from "../sidebar/look-context.tsx"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import { approvalAsked } from "../steps/stop/plan-approval.ts"
import { StageDecision } from "../steps/stop/StageDecision.tsx"
import { LandingActions, landingActionsShow } from "../steps/verify/LandingActions.tsx"
import { ReviewApproval } from "../steps/verify/ReviewApproval.tsx"
import { ApproveCard } from "../turn/ApproveCard.tsx"
import { useTurnSnapshot } from "../turn/projection.ts"
import { AgentChip } from "./AgentChip.tsx"
import { BarFacts } from "./BarFacts.tsx"
import { BarTitle } from "./BarTitle.tsx"
import { BarPlace, useTaskBar } from "./bar-slots.tsx"
import { factoryFacts } from "./factory-facts.ts"
import { resolveLiveStageJump } from "./live-stage-jump.ts"
import type { OwnerBarProps } from "./owner-bar-props.ts"
import { PanelToggle } from "./PanelToggle.tsx"
import { useTellPanel } from "./panel-agent.ts"
import { StepTrack } from "./StepTrack.tsx"
import { TaskActions } from "./TaskActions.tsx"
import { TaskAsk } from "./TaskAsk.tsx"
import { TaskListToggle } from "./TaskListToggle.tsx"
import { attentionCount, gateStateOf } from "./top-bar-helpers.ts"
import { useAgentStatus } from "./use-agent-status.ts"
import "./task-bar.css"

export { attentionCount }

type GateState = ReturnType<typeof gateStateOf>

/** An artifact, a file or its code, opened inside its task: what it was opened from leads back. */
function Within({
  from,
  name,
  back,
  picker,
}: { from: string } & NonNullable<OwnerBarProps["within"]>) {
  return (
    <>
      <button
        type="button"
        className="tb-up"
        aria-label={`Back to ${back.label}`}
        title={`Back to ${back.label}`}
        onClick={back.onClick}
      >
        <ArrowLeftIcon size={14} aria-hidden="true" />
        <span>{from}</span>
      </button>
      <span className="tb-slash" aria-hidden="true">
        /
      </span>
      <BarTitle>{name}</BarTitle>
      {picker}
    </>
  )
}

function Named({
  title,
  project,
  card,
  onBoard,
}: {
  title: string
  project: string
  card: string | undefined
  onBoard: ((card?: string) => void) | undefined
}) {
  return (
    <>
      {project ? <span className="tb-project">{project} /</span> : null}
      <BarTitle>{title}</BarTitle>
      {card !== undefined && onBoard ? (
        <button
          type="button"
          className="tb-board"
          title="Open on the Board"
          onClick={() => onBoard(card)}
        >
          {card}
        </button>
      ) : null}
    </>
  )
}

/** The factory the task runs on: its steps come from there, and there they are changed. */
function RunsOn({ task }: Pick<OwnerBarProps, "task">) {
  const { name, about, classic, address } = factoryFacts(task)
  if (classic || task.type === "review") return null
  return (
    <a
      className="tb-runs-on"
      href={address}
      title={`Factory: ${name} · ${about}. Open it to see or change how it works`}
      aria-label={`Factory: ${name}`}
      data-testid="task-runs-on"
    >
      <FactoryIcon size={14} aria-hidden="true" />
      <span>{name}</span>
    </a>
  )
}

/** The person's decision for the step in view, or where the change stands after it. */
function Decision({
  props,
  gate,
  onPage,
}: {
  props: OwnerBarProps
  gate: GateState
  /** The page under the row is the one decided on, and says first where that is done. */
  onPage: boolean
}) {
  const { task, live, api, reload } = props
  const turn = useTurnSnapshot(task.id)
  const { planApproval, reviewApproval, stageHold: hold } = gate
  const there = useApprovedThere(task)
  const now = useNow(there, 5000)
  // A publication is the App's own act; every other decision is made where the agent asks for it.
  if (there && (planApproval || reviewApproval || (hold !== null && hold.gate.kind !== "publish")))
    return approvalAsked(task, now) && !(onPage && (planApproval || reviewApproval)) ? (
      <OutsideDecide move="Approve" agent={agentName(task, undefined)} />
    ) : null
  return (
    <>
      {planApproval ? (
        <ApproveCard items={turn?.items ?? task.items ?? []} busy={live.busy} surface={props} />
      ) : null}
      {reviewApproval ? <ReviewApproval key={task.gate?.id} surface={props} /> : null}
      {hold !== null && task.factoryRun ? (
        <StageDecision
          key={`${hold.attempt.attemptId}:${hold.gate.gateId}`}
          task={task}
          run={task.factoryRun}
          hold={hold}
          api={api}
          reload={reload}
        />
      ) : null}
      {landingActionsShow(task) ? <LandingActions surface={props} /> : null}
    </>
  )
}

/** While the page is edited the decision waits out of sight: what finishes the edit has its place. */
function DecisionPlace({ children }: { children: ReactNode }) {
  const { decision, editing } = useTaskBar()
  const waits = editing.use() !== null
  return (
    <MainShortcutWaits value={waits}>
      <fieldset className="tb-decide" disabled={waits} aria-label="Your decision">
        <span className="ir-header-decisions">
          {children}
          <span className="tb-decide" ref={decision.set} />
        </span>
      </fieldset>
    </MainShortcutWaits>
  )
}

function KnownOrHint({ task, facts }: Pick<OwnerBarProps, "task" | "facts">) {
  const hint = useTaskBar().editing.use()
  // It speaks of the page, which the open code covers.
  const covered = useCodeOpen(task.id)
  if (hint === null || covered) return <BarFacts facts={facts} />
  return (
    <p className="tb-hint">
      <span>{hint}</span>
    </p>
  )
}

/** What can be done with the open page: Edit and Share, or while it is edited, Edit's own. */
function PageTools({ task, children }: { task: string; children: ReactNode }) {
  const { tools } = useTaskBar()
  const covered = useCodeOpen(task)
  return (
    <span className="tb-tools" ref={tools.set} data-covered={covered} data-testid="page-tools">
      {children}
    </span>
  )
}

/** The factory stage and round the address names. */
function routedStage(): { stageId?: string | undefined; attemptId?: string | undefined } {
  if (typeof window === "undefined") return {}
  const route = parseRoute(window.location.hash)
  return route.view === "task" ? { stageId: route.stageId, attemptId: route.attemptId } : {}
}

function FirstRow({
  props,
  reads: place,
  gate,
  stage,
  board,
  under,
}: {
  props: OwnerBarProps
  reads: "page" | "file" | "artifact"
  gate: GateState
  stage: string | undefined
  board: TaskCards
  /** The artifact or file that the open code lies over. */
  under: string | undefined
}) {
  const { task, api, within, asks, panel, onCopy, onBoard } = props
  const project = useProjectFacts(task)
  const now = useAgentStatus(task, { api })
  const codeOpen = useCodeOpen(task.id)
  const reading = useTaskBar().reading.use() !== null
  useTellPanel(now)
  const layout = useTerminalLayout()
  // An artifact is only read here; beside a step's own file its decision stays.
  const decides = place !== "artifact"
  const asksThere = useAskedThere(task, useTurnSnapshot(task.id)?.questions ?? [])
  const reads = {
    askedIn: asksThere ? agentName(task, undefined) : undefined,
    viewed: decides ? gate.step : null,
    stage: decides ? (stage ?? null) : null,
    approving: gate.planApproval,
    besideAgent:
      panel?.open === true && layout?.rightActive === true && layout.panel === "terminal",
  }
  const left =
    gate.left > 0 && props.onRevealTurn
      ? { count: gate.left, onShow: props.onRevealTurn }
      : undefined
  return (
    <header className="tb-head" data-testid="task-head">
      {props.onTaskList ? (
        <TaskListToggle look="bar" task={task.id} onOpen={props.onTaskList} />
      ) : null}
      <ProjectTile letters={project.letters} color={project.color} label={project.label} />
      {within ? (
        <Within from={under ?? task.title} {...within} />
      ) : (
        <Named
          title={task.title}
          project={project.label}
          card={board.cards[0]?.id}
          onBoard={onBoard}
        />
      )}
      {within ? null : <RunsOn task={task} />}
      {asks ? <TaskAsk asks={asks} reads={reads} tabs={props.tabs} left={left} /> : null}
      <KnownOrHint task={task} facts={props.facts} />
      {decides ? (
        <DecisionPlace>
          <Decision props={props} gate={gate} onPage={place === "page" && !codeOpen && !reading} />
        </DecisionPlace>
      ) : null}
      <PageTools task={task.id}>{props.tools}</PageTools>
      <TaskActions
        key={task.id}
        task={task}
        api={api}
        version={props.version}
        reload={props.reload}
        onCopy={onCopy}
        onDeleted={props.onDeleted}
        cost={props.cost}
        board={board}
        onBoard={onBoard}
        page={props.pageMenu}
        pageName={`This ${place}`}
      />
      {panel ? (
        <PanelToggle {...panel} agent={now.agent} name={now.name} state={now.state}>
          <AgentChip key={task.id} task={task} api={api} onCopy={onCopy} />
        </PanelToggle>
      ) : null}
    </header>
  )
}

export function TaskTopBar(given: OwnerBarProps) {
  const reading = useTaskBar().reading.use()
  // A step's own file is a page of the task, under its tab; any other file is read inside the task.
  const markdown = reading !== null && reading.step === true
  const file = markdown ? null : reading
  const codeOpen = useCodeOpen(given.task.id)
  const read = file ?? given.within
  const under = codeOpen ? read?.name : undefined
  // Over an artifact or a file the code names it and leads back to it; over a step, the step's tab does.
  const within =
    under === undefined ? read : { name: "Code", back: { label: under, onClick: closeCode } }
  const props = within === undefined ? given : { ...given, within }
  const reads = given.within ? "artifact" : file === null ? "page" : "file"
  const { task, tabs, view, onOpen, onOpenDoc } = props
  const { id } = task
  const turn = useTurnSnapshot(id)
  const route = routedStage()
  const stage = props.viewedStageId ?? route.stageId
  // The steps' files are read under one tab: what waits in the agent's window is said the same beside each.
  const standsAt = markdown && approvesOutside(task) ? (flowStepOf(task.stage) ?? view) : view
  const gate = gateStateOf(task, standsAt, turn, stage)
  const step = viewedStep(view)
  const board = useTaskCards(task.project, id)
  const files = useTaskCode(id)?.files ?? 0
  const showCode = useCallback(() => openReviewWorkspace(id), [id])
  // The file of the step in view, or the last one there is before it.
  const written = task.files.filter(({ name, exists }) => exists && stepFileOf(name) !== null)
  const own = written.find(({ name }) => name === NAMES[step ?? "plan"]) ?? written.at(-1)
  return (
    <div className="tb-bars" data-testid="interaction-topbar">
      <FirstRow props={props} reads={reads} gate={gate} stage={stage} board={board} under={under} />
      <StepTrack
        tabs={tabs}
        step={within ? null : step}
        activeKey={within ? "" : stage ? `stage:${stage}` : view}
        onOpen={(key) => {
          closeCode()
          onOpen(key)
        }}
        live={within ? null : resolveLiveStageJump(props, route.stageId, route.attemptId)}
        code={{ files, open: codeOpen, onOpen: showCode }}
        markdown={
          own && {
            open: markdown && !codeOpen,
            onOpen: () => {
              closeCode()
              if (!markdown) onOpenDoc(own.name)
            },
          }
        }
      />
      {props.place ? <BarPlace>{props.place}</BarPlace> : null}
    </div>
  )
}
