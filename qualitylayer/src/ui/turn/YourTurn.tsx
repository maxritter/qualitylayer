import { FLOW_STEPS, flowStepOf } from "../../core/flow.ts"
import { STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { type Api, api as liveApi } from "../api.ts"
import { useAskedThere } from "../asked-there.ts"
import { setDocumentFullSize, setDocumentReturn } from "../docs/mode.ts"
import { PLAN_TURN_READY } from "../docs/PlanTurn.tsx"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import {
  autonomous,
  defaultDoc,
  fileOf,
  resumeCommand,
  standingStep,
  stepPhase,
  stepView,
  viewedStep,
} from "../model.ts"
import { AgentTurn } from "../shell/AgentTurn.tsx"
import { StepQuiet } from "../steps/StepQuiet.tsx"
import { StepsAgentTurn } from "../steps/StepsAgentTurn.tsx"
import { STEPS_TURN_READY, StepTurn } from "../steps/StepTurn.tsx"
import { isFinalApprovalQuestion, isPlanApprovalQuestion } from "./ApproveCard.tsx"
import { cancelBatchMore, useBatchActions, useTurnData } from "./actions.ts"
import { FocusTurn } from "./FocusTurn.tsx"
import { GateTrack } from "./GateTrack.tsx"
import { HandedBack } from "./HandedBack.tsx"
import { foldingTurn } from "./projection.ts"
import { QuestionBatch } from "./QuestionBatch.tsx"

export function turnLayoutFor(view: string, api: Api = liveApi, _taskId?: string): boolean {
  if (api !== liveApi && api.currentTurnLayout !== true) return false
  const step = viewedStep(view)
  if (step === "plan") return PLAN_TURN_READY
  // A factory's own stage asks like every other one: a question can come anywhere.
  if (step === "implement" || step === "verify" || view.startsWith("stage:"))
    // These controls come from TaskDetail; waiting for the first turn snapshot remounts
    // the need card and discards any note the person already typed.
    return STEPS_TURN_READY
  return false
}
export function YourTurn(props: TaskSurfaceProps) {
  return <CurrentTurn {...props} />
}

/** The page of a step, or a custom factory's stage, the task has not reached. */
export function FutureStepQuiet({
  props,
  step,
}: {
  props: Pick<TaskSurfaceProps, "task" | "onOpen">
  step: ReturnType<typeof viewedStep>
}) {
  const currentStep = flowStepOf(props.task.stage)
  // A custom factory's task stands on one of its own stages, named as its track names it.
  const { factory } = props.task
  const custom = factory && factory.id !== STANDARD_FACTORY_ID ? factory : undefined
  const current =
    custom?.stageLabel ??
    FLOW_STEPS.find((row) => row.id === currentStep)?.label ??
    props.task.stage
  const line =
    step === "plan"
      ? `We’re still in ${current}. The Plan will appear here once the open questions are settled.`
      : step === "implement"
        ? `The task is still in ${current}. Build work appears here after you approve the Plan.`
        : "The built change will be checked here after implementation, then you review it and ship."
  return (
    <StepQuiet
      step={step ?? "verify"}
      kind="future"
      testId="future-step"
      line={line}
      back={{
        label: current,
        open: () =>
          props.onOpen(
            custom?.stageId
              ? `stage:${custom.stageId}`
              : currentStep
                ? stepView(props.task, currentStep)
                : defaultDoc(props.task),
          ),
      }}
    />
  )
}

function isShowingRecentReceipt(
  props: TaskSurfaceProps,
  turn: ReturnType<typeof useTurnData>,
  step: ReturnType<typeof viewedStep>,
) {
  if (props.task.question != null || turn?.questions.length) return false
  if (step !== flowStepOf(props.task.stage)) return false
  const receipt = props.task.answeredQuestions?.at(-1)
  if (!receipt?.revision) return false
  return receipt.delivered === false || Date.now() - receipt.at < 20_000
}

function isNonApprovalQuestion(
  task: TaskSurfaceProps["task"],
  question: NonNullable<TaskSurfaceProps["task"]["question"]>,
) {
  return !isPlanApprovalQuestion(task, question) && !isFinalApprovalQuestion(task, question)
}

function ActiveStepTurn({
  props,
  turn,
  step,
  send,
  readDocument,
}: {
  props: TaskSurfaceProps
  turn: ReturnType<typeof useTurnData>
  step: ReturnType<typeof viewedStep>
  send: ReturnType<typeof useBatchActions>
  readDocument: () => void
}) {
  const questions = turn?.questions.filter((q) => isNonApprovalQuestion(props.task, q)) ?? []
  const there = useAskedThere(props.task, questions)
  if (isShowingRecentReceipt(props, turn, step)) return <FocusTurn {...props} />
  const hasOpenQuestion = props.task.question != null || (turn?.questions.length ?? 0) > 0
  if (autonomous(props.task) && (step !== flowStepOf(props.task.stage) || !hasOpenQuestion)) {
    return <StepsAgentTurn {...props} />
  }
  const batched =
    turn?.batch && questions.some((q) => turn.batch?.links.some((link) => link.questionId === q.id))
  if (batched && turn) {
    return (
      <QuestionBatch
        turn={{ ...turn, questions }}
        there={there}
        send={send}
        theme={props.theme}
        taskId={props.task.id}
        artifactTask={{ id: props.task.id, api: props.api }}
        onOpenDoc={props.onOpen}
        onOpenAt={props.onOpenDoc}
        planDoc={fileOf(props.task, "plan")}
        documentName={fileOf(props.task, "plan")}
        live={props.task.live?.signals ?? null}
        resume={resumeCommand(props.task)}
        onCancelMore={(batch, id) => cancelBatchMore(props.task.id, batch, id)}
        onReadDocument={readDocument}
      />
    )
  }
  const single =
    props.task.question && isNonApprovalQuestion(props.task, props.task.question)
      ? props.task.question
      : null
  if (single !== null) {
    const presented = turn?.nativeQuestions?.[single.id]
    return (
      <FocusTurn {...props} presentation={typeof presented === "string" ? presented : undefined} />
    )
  }
  return <StepFallbackTurn props={props} turn={turn} step={step} />
}

function StepFallbackTurn({
  props,
  turn,
  step,
}: {
  props: TaskSurfaceProps
  turn: ReturnType<typeof useTurnData>
  step: ReturnType<typeof viewedStep>
}) {
  if (step === "plan") {
    if (turn && foldingTurn(turn)) {
      return (
        <div data-testid="turn-folding" data-open-items={props.task.openItems}>
          <AgentTurn {...props} />
        </div>
      )
    }
    return <GateTrack {...props} />
  }
  if (step === "implement" || step === "verify") return <StepTurn {...props} />
  return <AgentTurn {...props} />
}

function CurrentTurn(props: TaskSurfaceProps) {
  const turn = useTurnData(props.task, props.api, props.version + (props.activity ?? 0))
  const send = useBatchActions(props.task, props.reload)
  const future = stepPhase(props.task, props.view) === "future"
  if (!future && !turnLayoutFor(props.view, props.api, props.task.id)) return null
  const readDocument = () => {
    setDocumentReturn({ taskId: props.task.id, view: props.view })
    setDocumentFullSize(true)
  }
  const handback = props.task.items?.find((i) => i.kind === "handback")
  if (handback) {
    const plan = fileOf(props.task, "plan")
    const written = props.task.files.some((file) => file.name === plan && file.exists)
    return (
      <HandedBack
        item={handback}
        task={props.task}
        onCopy={props.onCopy}
        media={null}
        file={plan}
        onRead={written ? readDocument : undefined}
      />
    )
  }
  if (props.task.archived || props.task.stage === "shipped" || props.task.stage === "abandoned") {
    return <AgentTurn {...props} />
  }
  const step = standingStep(props.task, props.view)
  if (future) return <FutureStepQuiet props={props} step={step} />
  return (
    <ActiveStepTurn props={props} turn={turn} step={step} send={send} readDocument={readDocument} />
  )
}
