import { type ReactNode, useRef } from "react"
import { createPortal } from "react-dom"
import { flowStepOf } from "../../core/flow.ts"
import { setDocumentFullSize, setDocumentRecord } from "../docs/mode.ts"
import { parseRoute } from "../hooks-route.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import { stepView } from "../model.ts"
import { ProjectOrigin, useProjectFacts } from "../sidebar/look-context.tsx"
import { StageDecision } from "../steps/stop/StageDecision.tsx"
import { LandingActions, landingActionsShow } from "../steps/verify/LandingActions.tsx"
import { ReviewApproval } from "../steps/verify/ReviewApproval.tsx"
import { ApproveCard } from "../turn/ApproveCard.tsx"
import { useTurnSnapshot } from "../turn/projection.ts"
import { ShellApiContext } from "./context.ts"
import { resolveLiveStageJump } from "./live-stage-jump.ts"
import type { OwnerBarProps } from "./owner-bar-props.ts"
import { type LiveStageJump, StepTrack } from "./StepTrack.tsx"
import { TaskActions } from "./TaskActions.tsx"
import { TaskFactoryBadge } from "./TaskFactoryBadge.tsx"
import { attentionCount, computeTopBarGateState, useTopBarHosts } from "./top-bar-helpers.ts"

export { attentionCount, TaskActions, TaskFactoryBadge }

function TopBarGateRow({
  props,
  openCount,
  planApproval,
  reviewApproval,
  stageHold,
  showTurnPill,
  turnItems,
}: {
  props: OwnerBarProps
  openCount: number
  planApproval: boolean
  reviewApproval: boolean
  stageHold: ReturnType<typeof computeTopBarGateState>["stageHold"]
  showTurnPill: boolean
  turnItems: NonNullable<TaskSurfaceProps["task"]["items"]>
}) {
  return (
    <div
      className="ir-task-gate-row"
      id={`task-gate-track-${props.task.id}`}
      data-testid="task-gate-row"
    >
      {showTurnPill ? (
        <button
          type="button"
          className="ir-turn-pill"
          disabled={openCount === 0}
          onClick={(event) => {
            if (props.onRevealTurn) {
              props.onRevealTurn(event.currentTarget)
              return
            }
            setDocumentFullSize(false)
            setDocumentRecord(null)
            const current = flowStepOf(props.task.stage)
            if (current !== null) props.onOpen(stepView(props.task, current))
          }}
        >
          {openCount ? `Your turn · ${openCount}` : "Nothing needs you"}
        </button>
      ) : null}
      {planApproval ? (
        <ApproveCard items={turnItems} busy={props.live.busy} surface={props} />
      ) : null}
      {reviewApproval ? <ReviewApproval key={props.task.gate?.id} surface={props} /> : null}
      {stageHold !== null && props.task.factoryRun ? (
        <StageDecision
          key={`${stageHold.attempt.attemptId}:${stageHold.gate.gateId}`}
          task={props.task}
          run={props.task.factoryRun}
          hold={stageHold}
          api={props.api}
          reload={props.reload}
        />
      ) : null}
    </div>
  )
}

/** The step track: in the title's own row when it has room there, else as a strip of its own. */
function TopBarTrack({
  props,
  step,
  activeKey,
  host,
  livePill,
}: {
  props: OwnerBarProps
  step: ReturnType<typeof computeTopBarGateState>["step"]
  activeKey: string
  host: HTMLElement | null
  livePill: LiveStageJump | null
}) {
  const track = {
    tabs: props.tabs,
    step,
    activeKey,
    onOpen: props.onOpen,
    approves: true,
    starting: props.task.action === "implement",
  }
  if (host !== null) return createPortal(<StepTrack {...track} look="header" />, host)
  return <StepTrack {...track} look="strip" livePill={livePill} />
}

/** The factory stage and attempt the address names. */
function routedStage(): { stageId?: string; attemptId?: string } {
  if (typeof window === "undefined") return {}
  const route = parseRoute(window.location.hash)
  if (route.view !== "task") return {}
  return { stageId: route.stageId, attemptId: route.attemptId }
}

export function TaskTopBar(props: OwnerBarProps) {
  const root = useRef<HTMLDivElement | null>(null)
  // 4+ custom factory stages automatically move to the full-width second row so Approve is never crowded.
  const forceSecondRow = props.tabs.length >= 4
  const { header, decisionHost, originHost, stepsHost } = useTopBarHosts(
    root,
    props.track === false || forceSecondRow ? false : props.track,
  )
  const project = useProjectFacts(props.task)
  const turn = useTurnSnapshot(props.task.id)
  const route = routedStage()
  const effectiveStageId = props.viewedStageId ?? route.stageId
  const { step, openCount, planApproval, reviewApproval, stageHold, showGateRow, showTurnPill } =
    computeTopBarGateState(props.task, props.view, turn, effectiveStageId)
  const livePill = resolveLiveStageJump(props, route.stageId, route.attemptId)
  const activeKey = effectiveStageId ? `stage:${effectiveStageId}` : props.view
  const placeDecision = (element: ReactNode) =>
    decisionHost ? createPortal(element, decisionHost) : element
  return (
    <ShellApiContext.Provider value={props.api}>
      <div
        ref={root}
        className="ir-topbar"
        data-testid="interaction-topbar"
        data-unified="true"
        data-gate-row={showGateRow}
      >
        {props.children}
        <div className="ir-workflow-row">
          {props.track === false ? null : (
            <TopBarTrack
              props={props}
              step={step}
              activeKey={activeKey}
              host={forceSecondRow ? null : stepsHost}
              livePill={livePill}
            />
          )}
          {showGateRow
            ? placeDecision(
                <TopBarGateRow
                  props={props}
                  openCount={openCount}
                  planApproval={planApproval}
                  reviewApproval={reviewApproval}
                  stageHold={stageHold}
                  showTurnPill={showTurnPill}
                  turnItems={turn?.items ?? props.task.items ?? []}
                />,
              )
            : null}
        </div>
        {landingActionsShow(props.task) ? placeDecision(<LandingActions surface={props} />) : null}
        {originHost !== null ? createPortal(<ProjectOrigin project={project} />, originHost) : null}
        {props.factory === false ? null : originHost?.parentElement ? (
          createPortal(<TaskFactoryBadge task={props.task} />, originHost.parentElement)
        ) : (
          <TaskFactoryBadge task={props.task} />
        )}
        {props.actions === false ? null : <TaskActions {...props} host={header} />}
      </div>
    </ShellApiContext.Provider>
  )
}
