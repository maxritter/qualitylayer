import { FactoryIcon } from "lucide-react"
import { type ReactNode, useRef } from "react"
import { createPortal } from "react-dom"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { TaskCost } from "../../core/cost/labels.ts"
import { flowStepOf } from "../../core/flow.ts"
import { STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { setDocumentFullSize, setDocumentRecord } from "../docs/mode.ts"
import { parseRoute } from "../hooks-route.ts"
import { routeHash } from "../hooks-route-hash.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import { stepView } from "../model.ts"
import { factoryStageDoc } from "../model-tabs.ts"
import { ProjectOrigin, useProjectFacts } from "../sidebar/look-context.tsx"
import { StageDecision } from "../steps/stop/StageDecision.tsx"
import { LandingActions, landingActionsShow } from "../steps/verify/LandingActions.tsx"
import { ReviewApproval } from "../steps/verify/ReviewApproval.tsx"
import { ApproveCard } from "../turn/ApproveCard.tsx"
import { useTurnSnapshot } from "../turn/projection.ts"
import { ShellApiContext } from "./context.ts"
import { type LiveStageJump, StepTrack } from "./StepTrack.tsx"
import { TaskActions } from "./TaskActions.tsx"
import { attentionCount, computeTopBarGateState, useTopBarHosts } from "./top-bar-helpers.ts"

export { attentionCount, TaskActions }

type OwnerBarProps = TaskSurfaceProps & {
  cost?: TaskCost | null
  actions?: boolean
  /** False while an artifact is open: its tools take the header's room. */
  factory?: boolean
  /** False while a task's artifact is open: the artifact's own bar stands under the header, with no step track. */
  track?: boolean
  viewedStageId?: string
  viewedAttemptId?: string
  onJumpToExecutingStage?: (stageId: string, attemptId?: string) => void
  onOpenFactory?: (factoryId: string) => void
}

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

function resolveLiveStageJump(
  props: OwnerBarProps,
  routeStageId: string | undefined,
  routeAttemptId: string | undefined,
): LiveStageJump | null {
  const run = props.task.factoryRun
  if (!run?.executingStageId) return null
  if (run.status === "completed" || run.status === "cancelled") return null
  const execStage = run.pinnedSpec.blueprint.stages[run.executingStageId]
  if (!execStage) return null
  const execAttempt = run.attempts.find((a) => a.attemptId === run.executingAttemptId)
  const viewedStageId =
    props.viewedStageId ??
    routeStageId ??
    props.tabs.find((tab) => tab.key === props.view)?.stageId ??
    undefined
  const viewedAttemptId = props.viewedAttemptId ?? routeAttemptId
  const viewingDifferentStage =
    viewedStageId !== undefined && viewedStageId !== run.executingStageId
  const viewingDifferentAttempt =
    viewedAttemptId !== undefined &&
    run.executingAttemptId !== null &&
    viewedAttemptId !== run.executingAttemptId
  if (!viewingDifferentStage && !viewingDifferentAttempt) return null
  return {
    stageLabel: execStage.displayName,
    ...(execAttempt && execAttempt.visit > 1 ? { round: execAttempt.visit } : {}),
    onJump: () => {
      if (props.onJumpToExecutingStage && run.executingStageId) {
        props.onJumpToExecutingStage(run.executingStageId, run.executingAttemptId ?? undefined)
      } else if (typeof window !== "undefined") {
        window.location.hash = routeHash({
          view: "task",
          id: props.task.id,
          doc: factoryStageDoc(props.task, execStage),
          stageId: execStage.id,
          ...(run.executingAttemptId ? { attemptId: run.executingAttemptId } : {}),
        })
      }
    },
  }
}

const CLASSIC = "Runs without a factory: made before version 16, or started as a chat."

export function TaskFactoryBadge({ task }: Pick<OwnerBarProps, "task">) {
  // A review on its own never had a factory: there is nothing to name.
  if (task.type === "review") return null
  const run = task.factoryRun
  const id = run?.factoryId ?? task.factoryId ?? task.factory?.id
  const classic = task.isClassic || !id
  const name = classic
    ? "Classic"
    : id === STANDARD_FACTORY_ID
      ? "Standard"
      : (run?.factoryName ?? task.displayName ?? task.factory?.name ?? id)
  const count =
    task.stageCount ?? run?.pinnedSpec.blueprint?.stageOrder.length ?? (classic ? 3 : null)
  const digest = run?.definitionDigest ?? task.pinDigest
  const overrides = Object.entries(run?.parameters ?? {}).filter(
    ([, v]) => v.origin !== "factory" && v.origin !== "default",
  )
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="ir-factory-chip"
            data-testid="task-factory-chip"
            title={classic ? CLASSIC : undefined}
          />
        }
      >
        <FactoryIcon size={13} />
        {name}
        {!classic && id !== STANDARD_FACTORY_ID && count ? ` · ${count} stages` : null}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="grid w-80 gap-2 p-4 text-[13px]"
        aria-label="Factory snapshot"
      >
        <strong>{name}</strong>
        <span>
          {classic
            ? CLASSIC
            : task.source === "builtin" || run?.pinnedSpec.builtIn || id === STANDARD_FACTORY_ID
              ? "Built-in"
              : "Repository"}
          {!classic && count ? ` · ${count} stages` : ""}
        </span>
        {overrides.length > 0 ? (
          <dl className="grid max-h-48 grid-cols-[1fr_auto] gap-1 overflow-auto">
            {overrides.map(([key, v]) => (
              <div key={key} className="contents">
                <dt>{run?.pinnedSpec.parameters?.[key]?.label ?? key}</dt>
                <dd className="font-mono">{String(v.value)}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {digest ? (
          <span className="break-all text-xs text-muted-foreground">
            Pinned · <code>{digest}</code>
          </span>
        ) : null}
        <a
          className="q-link"
          href={routeHash({
            view: "factories",
            project: task.project,
            ...(id ? { factoryId: id } : {}),
          })}
        >
          {classic ? "Browse factories" : "Open factory"}
        </a>
      </PopoverContent>
    </Popover>
  )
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
  const parsedRoute =
    typeof window !== "undefined" ? parseRoute(window.location.hash) : { view: "home" as const }
  const routeStageId = parsedRoute.view === "task" ? parsedRoute.stageId : undefined
  const routeAttemptId = parsedRoute.view === "task" ? parsedRoute.attemptId : undefined
  const effectiveStageId = props.viewedStageId ?? routeStageId
  const { step, openCount, planApproval, reviewApproval, stageHold, showGateRow, showTurnPill } =
    computeTopBarGateState(props.task, props.view, turn, effectiveStageId)
  const livePill = resolveLiveStageJump(props, routeStageId, routeAttemptId)
  const activeKey = effectiveStageId ? `stage:${effectiveStageId}` : props.view
  const placeDecision = (element: ReactNode) =>
    decisionHost ? createPortal(element, decisionHost) : element
  const trackNode =
    props.track === false ? null : !forceSecondRow && stepsHost !== null ? (
      createPortal(
        <StepTrack
          tabs={props.tabs}
          step={step}
          activeKey={activeKey}
          onOpen={props.onOpen}
          approves
          starting={props.task.action === "implement"}
          look="header"
        />,
        stepsHost,
      )
    ) : (
      <StepTrack
        tabs={props.tabs}
        step={step}
        activeKey={activeKey}
        onOpen={props.onOpen}
        approves
        starting={props.task.action === "implement"}
        look="strip"
        livePill={livePill}
      />
    )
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
          {trackNode}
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
