// The page of a stage, of any factory and of a review: one frame, and in it either the list of what
// agents do (StageProgress) or what the person reads at a stop (StopPage). `stage-view.ts` says which;
// this file only gathers what each of them needs.

import { type ReactElement, useRef, useState } from "react"
import type { ItemAnswer } from "../../core/items.ts"
import type { Api, DocSections, TaskDetail } from "../api.ts"
import type { ArtifactHostValue } from "../artifact/ArtifactPreview.tsx"
import { iconByName, surfaceIcon } from "../factory/factory-icons.ts"
import { agentInfo } from "../model-core.ts"
import { approvesOutside } from "../outside.ts"
import { CodeSwitch, type SwitchWord } from "../review-workspace/CodeSwitch.tsx"
import { useOptionalRuns } from "../run-context.tsx"
import { nobodyWorks } from "../shell/nobody.ts"
import { STEP_ICON } from "../shell/StepTrack.tsx"
import type { StepDocument } from "../step-page/document.ts"
import type { StepLive } from "../step-page/live.ts"
import { OriginalRequest } from "../step-page/OriginalRequest.tsx"
import { planPreparation } from "../step-page/state-preparation.ts"
import { useSelectionMark } from "../step-page/step-page-hooks.ts"
import { STEP_TITLES } from "../step-page/titles.ts"
import { ReviewDrafts } from "./factory/ReviewDrafts.tsx"
import { parseDrafts } from "./factory/review-drafts.ts"
import { StageMemoryPill } from "./factory/StageMemoryPill.tsx"
import { StageProgress } from "./progress/StageProgress.tsx"
import type { StageFrameProps } from "./StageFrame.tsx"
import { StageRounds } from "./StageRounds.tsx"
import type { StageView } from "./stage-view.ts"
import { DocumentRevisions } from "./stop/DocumentRevisions.tsx"
import { type DecidedRow, decidedRows } from "./stop/decided-rows.ts"
import { callsLeftOf } from "./stop/plan-approval.ts"
import { ReviewActions } from "./stop/ReviewActions.tsx"
import { StopAbove } from "./stop/StopAbove.tsx"
import { StopComponents } from "./stop/StopDocument.tsx"
import { DecidedLine, StopLines } from "./stop/StopLines.tsx"
import { StopPage } from "./stop/StopPage.tsx"
import { type DrawTools, type ShownPage, StopTools } from "./stop/StopTools.tsx"
import { lineUnderTitle } from "./stop/stop-meta.ts"
import { useStageText } from "./stop/use-stage-text.ts"

export type StagePageProps = {
  task: TaskDetail
  view: StageView
  /** The step's document and its sections, as last seen whole. */
  document: StepDocument | null
  sections: DocSections | null
  answers: Readonly<Record<string, ItemAnswer>>
  host: ArtifactHostValue
  live: StepLive | undefined
  api: Api | undefined
  reload: (() => void) | undefined
  /** A decision is being confirmed: a component's own frame gives way to its plain drawing. */
  approvalActive?: boolean | undefined
  onSelectAttempt?: ((attemptId: string) => void) | undefined
}

function iconOf({ stage, step, surface }: StageView) {
  if (surface === "review") return surfaceIcon("reviews")
  const usual = surface === "plan" || surface === "build" || surface === "verify"
  const fallback = usual ? STEP_ICON[step] : surfaceIcon(surface)
  return stage === null ? fallback : iconByName(stage.icon, fallback)
}

function titleOf({ stage, step, surface }: StageView): string {
  if (surface === "review") return "Review"
  return stage?.displayName ?? STEP_TITLES[step]
}

/** What the switch calls this side: the agents' progress, a page before the build, or its result. */
function sideOf({ body, surface }: StageView): SwitchWord {
  if (body === "list") return "Progress"
  return surface === "verify" || surface === "review" ? "Result" : "Page"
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

function RoundsAndReview({
  props: { task, view, api, reload, onSelectAttempt },
  idle,
}: {
  props: StagePageProps
  idle: boolean
}) {
  const record = task.reviewOnly?.record ?? null
  return (
    <>
      <StageRounds
        attempts={view.attempts}
        shown={view.attempt?.attemptId}
        idle={idle}
        onSelect={(id) => onSelectAttempt?.(id)}
      />
      {view.surface === "review" && record !== null ? (
        <ReviewActions
          key={`${record.head}:${record.took}`}
          record={record}
          task={task}
          api={api}
          reload={reload}
        />
      ) : null}
    </>
  )
}

/** What the person answered so far stays readable, and theirs to change, before a page is drawn. */
function DecidedSoFar({
  task,
  live,
  rows,
  opened,
  show,
}: Pick<StagePageProps, "task" | "live"> & {
  rows: DecidedRow[]
  opened: string | null
  show: (line: string | null) => void
}) {
  return (
    <StopLines open={opened} show={show}>
      <DecidedLine
        rows={rows}
        taskId={task.id}
        who={agentInfo(task.session?.agent).name}
        live={live}
      />
    </StopLines>
  )
}

export function StagePage(props: StagePageProps): ReactElement {
  const { task, view, document, sections, answers, host, live, api, reload } = props
  const root = useRef<HTMLDivElement | null>(null)
  // Here, so the line that was opened still is when the page was away for a while.
  const [opened, setOpened] = useState<string | null>(null)
  const idle = nobodyWorks(task, useOptionalRuns()?.runs ?? [])
  const text = useStageText(task, view, api)
  const closed = task.archived || task.stage === "shipped" || task.stage === "abandoned"
  const decided = decidedRows(
    task,
    answers,
    live !== undefined && !closed && !approvesOutside(task),
  )
  useSelectionMark(root, closed || view.body !== "list" ? undefined : live)
  const preparing = view.surface === "plan" ? planPreparation(task, document) : undefined
  const markdown = markdownOf(props, text, preparing !== undefined)
  const tools = (shown: ShownPage | null, draw: DrawTools) => (
    <StopTools
      shown={shown}
      task={task}
      view={view}
      title={titleOf(view)}
      markdown={markdown}
      document={readsFile(view) ? document : null}
      sections={sections}
      host={host}
      live={live}
      api={api}
      draw={draw}
    />
  )
  const memory = <StageMemoryPill task={task} stageId={view.key} api={api} />
  const name = titleOf(view)
  const frame: Omit<StageFrameProps, "children" | "title"> & { title: string } = {
    icon: iconOf(view),
    title: name,
    stage: view.key,
    step: view.step,
    rootRef: root,
    switcher: <CodeSwitch taskId={task.id} word={sideOf(view)} />,
    actions: <RoundsAndReview props={props} idle={idle} />,
  }

  if (view.body === "list")
    return (
      <StageProgress
        task={task}
        view={view}
        api={api}
        reload={reload}
        live={live}
        frame={{
          ...frame,
          actions: (
            <>
              {frame.actions}
              {memory}
              {tools(null, ({ copy, share }) => (
                <>
                  {copy}
                  {share}
                </>
              ))}
            </>
          ),
          lines:
            view.surface === "plan" ? (
              <DecidedSoFar {...{ task, live, opened }} rows={decided} show={setOpened} />
            ) : null,
          banner: preparing?.request ? (
            <OriginalRequest key={task.id} request={preparing.request} />
          ) : null,
        }}
      />
    )

  const drafts = draftsOf(view)
  return (
    <StopPage
      task={task}
      view={view}
      frame={{
        ...frame,
        meta: lineUnderTitle(task, view, { callsLeft: callsLeftOf(task, answers), idle }),
      }}
      host={host}
      markdown={drafts === null ? markdown : ""}
      reading={text === null}
      document={document}
      sections={sections}
      decided={decided}
      live={live}
      api={api}
      reload={reload}
      memory={memory}
      tools={tools}
      above={<StopAbove task={task} view={view} api={api} reload={reload} />}
      revisions={
        view.surface === "plan" && document !== null ? (
          <DocumentRevisions task={task} markdown={document.markdown} api={api} />
        ) : null
      }
      instead={drafts === null ? undefined : <ReviewDrafts task={task} drafts={drafts} api={api} />}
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
