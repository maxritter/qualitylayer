// The page of a stage, of any factory and of a review: one frame, and in it either the list of what
// agents do (StageProgress) or what the person reads at a stop (StopPage). `stage-view.ts` says which;
// this file only gathers what each of them needs.

import { type ReactElement, useRef } from "react"
import type { Api, DocSections, TaskDetail } from "../api.ts"
import type { ArtifactHostValue } from "../artifact/ArtifactPreview.tsx"
import { useNow } from "../hooks.ts"
import { SharedOrigin } from "../open-shared/SharedOrigin.tsx"
import { approvesOutside } from "../outside.ts"
import { useOptionalRuns } from "../run-context.tsx"
import type { Fact } from "../shell/bar-facts.ts"
import { approvalMessage } from "../shell/landing-state.ts"
import { nobodyWorks, startingRun } from "../shell/nobody.ts"
import type { StepDocument } from "../step-page/document.ts"
import type { StepLive } from "../step-page/live.ts"
import { OriginalRequest } from "../step-page/OriginalRequest.tsx"
import { planPreparation } from "../step-page/state-preparation.ts"
import { useSelectionMark } from "../step-page/step-page-hooks.ts"
import { STEP_TITLES } from "../step-page/titles.ts"
import { EnvironmentLine } from "./EnvironmentLine.tsx"
import { ReviewDrafts } from "./factory/ReviewDrafts.tsx"
import { parseDrafts } from "./factory/review-drafts.ts"
import { StageMemory } from "./factory/StageMemory.tsx"
import { usePartsPage } from "./large-change/PartsPage.tsx"
import { StageProgress } from "./progress/StageProgress.tsx"
import { workFacts } from "./progress/work-facts.ts"
import { endedAlone, RunResult, resultFacts } from "./RunResult.tsx"
import { StageFrame, type StageFrameProps } from "./StageFrame.tsx"
import { StageRounds } from "./StageRounds.tsx"
import type { StageView } from "./stage-view.ts"
import { DocumentRevisions } from "./stop/DocumentRevisions.tsx"
import { decidedRows } from "./stop/decided-rows.ts"
import { ReviewActions } from "./stop/ReviewActions.tsx"
import { StopAbove } from "./stop/StopAbove.tsx"
import { StopComponents } from "./stop/StopDocument.tsx"
import { StopPage } from "./stop/StopPage.tsx"
import { type DrawTools, type ShownPage, StopTools } from "./stop/StopTools.tsx"
import { standsWords } from "./stop/stop-meta.ts"
import { useStageText } from "./stop/use-stage-text.ts"
import "./factory/factory-stages.css"

export type StagePageProps = {
  task: TaskDetail
  view: StageView
  /** The step's document and its sections, as last seen whole. */
  document: StepDocument | null
  sections: DocSections | null
  host: ArtifactHostValue
  live: StepLive | undefined
  api: Api | undefined
  reload: (() => void) | undefined
  /** A decision is being confirmed: a component's own frame gives way to its plain drawing. */
  approvalActive?: boolean | undefined
  onSelectAttempt?: ((attemptId: string) => void) | undefined
  /** Opens another step of the task. */
  onOpenStage?: ((stageId: string) => void) | undefined
}

function titleOf({ stage, step, surface }: StageView): string {
  if (surface === "review") return "Review"
  return stage?.displayName ?? STEP_TITLES[step]
}

/** The panels this stage's component draws from data the agent wrote; the plain document shows them. */
function componentsOf(task: TaskDetail, view: StageView) {
  const { stage, surface } = view
  if (surface === "review") return []
  const others = Object.values(view.run?.pinnedSpec.blueprint.stages ?? {}).flatMap((each) =>
    each.component && each.surface !== "plan" ? [each.component] : [],
  )
  const own = (task.componentSections ?? []).filter((section) =>
    surface === "plan"
      ? !others.includes(section.component)
      : section.component === stage?.component,
  )
  const blocks = (task.pageBlocks ?? [])
    .filter((block) => block.surface === surface && block.view.data !== null)
    .map((block) => ({ ...block.view, title: block.title }))
  const drawn = new Set(blocks.map((block) => block.component))
  return [...blocks, ...own.filter((section) => !drawn.has(section.component))]
}

/** What an own stage has to read; a pull request review's drafts have a drawing of their own. */
function draftsOf(view: StageView) {
  return view.run?.pinnedSpec.kind === "review" && view.surface === "stage"
    ? parseDrafts(view.attempt?.output ?? "")
    : null
}

const readsFile = ({ surface }: StageView) => surface === "plan" || surface === "verify"

/** What this stage wrote for the person: its step's file, or its own words. */
function markdownOf(
  { view, document }: Pick<StagePageProps, "view" | "document">,
  text: string | null,
  preparing: boolean,
): string {
  if (!readsFile(view)) return text ?? ""
  return preparing ? "" : (document?.markdown ?? "")
}

function Rounds({
  props: { view, onSelectAttempt },
  idle,
}: {
  props: StagePageProps
  idle: boolean
}) {
  // The Plan and the result keep nothing of a round but their one page, which holds the newest.
  if (view.surface === "plan" || view.surface === "verify") return null
  return (
    <StageRounds
      attempts={view.attempts}
      shown={view.attempt?.attemptId}
      idle={idle}
      onSelect={(id) => onSelectAttempt?.(id)}
    />
  )
}

/** A finished review is not approved: what the person starts from it stands where Approve would. */
function reviewMoves({ task, view, api, reload }: StagePageProps) {
  const record = view.surface === "review" ? task.reviewOnly?.record : null
  if (!record) return null
  return (
    <ReviewActions
      key={`${record.head}:${record.took}`}
      record={record}
      task={task}
      api={api}
      reload={reload}
    />
  )
}

/** What a stop says of itself that neither its tab nor its decision does. */
function standing(...[task, view, idle]: Parameters<typeof standsWords>): Fact[] {
  const line = standsWords(task, view, idle)
  if (line === undefined || line === "") return []
  const title = view.surface === "plan" ? approvalMessage(task, false) : undefined
  return [{ key: "stands", words: line.charAt(0).toUpperCase() + line.slice(1), title }]
}

/** What was asked stands over the first step, where nothing else says yet what this is about. */
function askedFor(task: TaskDetail, view: StageView, document: StepDocument | null) {
  const plan = view.surface === "plan" ? planPreparation(task, document) : undefined
  const first = task.factoryRun?.pinnedSpec.blueprint.stageOrder[0] === view.key
  return {
    preparing: plan !== undefined,
    asked: plan?.request ?? (first ? task.request : undefined),
  }
}

export function StagePage(props: StagePageProps): ReactElement {
  const { task, view, document, sections, host, live, api, reload } = props
  const root = useRef<HTMLDivElement | null>(null)
  const runs = useOptionalRuns()?.runs ?? []
  // Its words change with time while agents work, and while a stop's page may still be drawn.
  const now = useNow(view.body === "list" || view.stop?.state === "open", 30_000)
  const idle = nobodyWorks(task, runs)
  const parts = usePartsPage(task, view)
  const text = useStageText(task, view, api)
  const closed = task.archived || task.stage === "shipped" || task.stage === "abandoned"
  const decided = decidedRows(task, live !== undefined && !closed && !approvesOutside(task))
  useSelectionMark(root, closed || view.body !== "list" ? undefined : live)
  const { preparing, asked } = askedFor(task, view, document)
  const markdown = markdownOf(props, text, preparing)
  const tools = (shown: ShownPage | null, draw: DrawTools) => (
    <StopTools
      shown={shown}
      task={task}
      view={view}
      title={name}
      markdown={markdown}
      document={readsFile(view) ? document : null}
      host={host}
      live={live}
      api={api}
      draw={draw}
    />
  )
  const name = titleOf(view)
  const memory = (
    <>
      <SharedOrigin task={task} surface={view.surface} api={api} />
      <StageMemory task={task} stageId={view.key} api={api} />
    </>
  )
  const frame: Omit<StageFrameProps, "children" | "name"> & { name: string } = {
    name,
    stage: view.key,
    step: view.step,
    rootRef: root,
    tools: <Rounds props={props} idle={idle} />,
    decision: reviewMoves(props),
    banner: <EnvironmentLine task={task} view={view} />,
  }

  const ended = endedAlone(view)
  if (ended !== null)
    return (
      <StageFrame {...frame} facts={resultFacts(ended)} lines={memory}>
        <RunResult task={task} run={ended} now={now} />
      </StageFrame>
    )

  if (parts.leads)
    return (
      <StageFrame {...frame} facts={[]} lines={memory}>
        {parts.page}
      </StageFrame>
    )

  if (view.body === "list")
    return (
      <StageProgress
        task={task}
        view={view}
        document={document}
        api={api}
        reload={reload}
        live={live}
        onOpenStage={props.onOpenStage}
        frame={{
          ...frame,
          facts: workFacts(task, view, now, startingRun(task, runs) !== undefined),
          tools: (
            <>
              {frame.tools}
              {tools(null, ({ copy, share }) => (
                <>
                  {copy}
                  {share}
                </>
              ))}
            </>
          ),
          lines: memory,
          banner: asked ? (
            <OriginalRequest key={task.id} request={asked} ticket={task.ticket} />
          ) : (
            frame.banner
          ),
        }}
      />
    )

  const drafts = draftsOf(view)
  const instead =
    drafts === null ? parts.page : <ReviewDrafts task={task} drafts={drafts} api={api} />
  return (
    <StopPage
      task={task}
      view={view}
      frame={{
        ...frame,
        facts: standing(task, view, idle),
      }}
      host={host}
      markdown={instead === null ? markdown : ""}
      reading={text === null}
      document={document}
      sections={sections}
      decided={decided}
      live={live}
      api={api}
      reload={reload}
      onOpenStage={props.onOpenStage}
      tools={tools}
      above={
        <>
          {memory}
          <StopAbove task={task} view={view} api={api} reload={reload} />
        </>
      }
      revisions={
        view.surface === "plan" && document !== null ? (
          <DocumentRevisions task={task} markdown={document.markdown} api={api} />
        ) : null
      }
      instead={instead ?? undefined}
      below={
        <StopComponents
          sections={componentsOf(task, view)}
          kind={view.surface === "stage" ? "stage" : "plan-block"}
          run={view.run}
          theme={host.theme ?? "light"}
          approvalActive={props.approvalActive}
          host={{ taskId: task.id, api, live }}
        />
      }
    />
  )
}
