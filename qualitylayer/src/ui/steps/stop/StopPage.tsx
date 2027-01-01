// A stop: the page the agent drew for the person, or the same content as a plain document. QualityLayer's
// own facts and the decision stand in the task's first row, the page's tools in the second. One component for every stop of every factory and for a review.

import type { ReactElement, ReactNode } from "react"
import { reviewRechecking } from "../../../core/interaction-shell/status-helpers.ts"
import { drawsPage } from "../../../core/stop/drawing.ts"
import type { Api, DocSections, TaskDetail } from "../../api.ts"
import type { ArtifactHostValue } from "../../artifact/ArtifactPreview.tsx"
import { editHint } from "../../artifact/edit/edit-notes.ts"
import { agentInfo } from "../../model-core.ts"
import { approvesOutside } from "../../outside.ts"
import { openReviewWorkspace } from "../../review-workspace/open.ts"
import { useBarEditing } from "../../shell/bar-slots.tsx"
import { finalApproved } from "../../shell/lines.ts"
import type { StepDocument } from "../../step-page/document.ts"
import type { StepLive } from "../../step-page/live.ts"
import { type FactoryPlace, factoryPlace } from "../progress/place.ts"
import { StageFrame, type StageFrameProps } from "../StageFrame.tsx"
import { StageCard } from "../stage-card/StageCard.tsx"
import { stageText } from "../stage-card/stage-text.ts"
import type { StageView } from "../stage-view.ts"
import { BehindPage } from "./BehindPage.tsx"
import { DrawnPage } from "./DrawnPage.tsx"
import type { DecidedRow } from "./decided-rows.ts"
import { EditViews } from "./EditViews.tsx"
import { factsPanels } from "./facts-panels.tsx"
import { InsteadOfPage } from "./InsteadOfPage.tsx"
import { PageActions } from "./PageActions.tsx"
import { PageNotes } from "./PageNotes.tsx"
import { ProofDialog } from "./ProofDialog.tsx"
import { ProofSection } from "./ProofRows.tsx"
import { IN_LINES } from "./plain-document.ts"
import { StopCompare } from "./StopCompare.tsx"
import { StopDocument } from "./StopDocument.tsx"
import { StopFactsLine } from "./StopFactsLine.tsx"
import { DecidedList } from "./StopLines.tsx"
import { StopPageLines } from "./StopPageLines.tsx"
import type { DrawTools, ShownPage } from "./StopTools.tsx"
import { useSavePage } from "./save-page.tsx"
import { type StopOnScreen, useStopPage } from "./use-stop-page.ts"

export type StopPageProps = {
  task: TaskDetail
  view: StageView
  /** The stage's frame; the facts and the page's own tools are added here. */
  frame: Omit<StageFrameProps, "children" | "lines" | "name"> & { name: string }
  host: ArtifactHostValue
  /** The document this stop has without a page: the step's file, or what the stage wrote. */
  markdown: string
  /** That document is still being read. */
  reading?: boolean
  document: StepDocument | null
  sections: DocSections | null
  /** What the person decided, each answer with Change while it can still move. */
  decided: readonly DecidedRow[]
  live: StepLive | undefined
  api: Api | undefined
  reload: (() => void) | undefined
  /** Copy and Share for what is on the screen: this version of the page, or the document. */
  tools?: (shown: ShownPage | null, draw: DrawTools) => ReactNode
  /** What changed in the document's text since its last version, as a button of the line. */
  revisions?: ReactNode
  /** What stands above the page: the small-change choice, a pull request, Jira. */
  above?: ReactNode
  /** After the plain document: a factory's component panels. */
  below?: ReactNode
  /** Opens another step of the task. */
  onOpenStage?: ((stageId: string) => void) | undefined
  /** Another drawing of what the stage wrote (a pull request review's drafts). */
  instead?: ReactNode
}

type Part = { props: StopPageProps; stop: StopOnScreen }

const noTools = (_shown: ShownPage | null, draw: DrawTools) => draw({ copy: null, share: null })

function Actions({ props, stop }: Part) {
  const { frame, tools = noTools, api } = props
  const { page, drawn, editing, manager, setBeside } = stop
  const saving = useSavePage(props.task, api)
  const beside = {
    compare: page?.compare && api !== undefined ? () => setBeside("compare") : undefined,
    variations: manager && stop.theirs ? () => setBeside("variations") : undefined,
    source: manager?.api.artifactMutate ? () => setBeside("source") : undefined,
    save: page !== null && saving.save !== undefined ? () => saving.save?.(page) : undefined,
    back: editing.aside ? () => setBeside(null) : undefined,
  }
  return (
    <>
      {editing.on ? null : frame.tools}
      {saving.dialog}
      {tools(stop.shown, (parts) => (
        <PageActions
          file={page?.file ?? null}
          drawn={drawn}
          outline={stop.outline}
          tools={parts}
          beside={beside}
          variations={editing.variations.count}
          comments={stop.edits.comments}
          kept={stop.edits.kept}
          sends={stop.edits.sends}
        />
      ))}
    </>
  )
}

/** The drawn page with its variations, and how the person marks and changes it. */
function Drawn({ props, stop }: Part) {
  const { task, host } = props
  const { page, comments, editing } = stop
  if (page === null) return null
  return (
    <>
      <EditViews
        html={stop.drawn?.html}
        manager={stop.manager}
        host={host}
        title={stop.title}
        beside={stop.beside}
        onClose={() => stop.setBeside(null)}
        onCount={editing.variations.setCount}
      />
      <DrawnPage
        key={`${task.id}:${page.file}`}
        task={task.id}
        step={props.view.key}
        aside={editing.aside}
        edit={stop.told}
        host={host}
        file={page.file}
        title={stop.title}
        signal={page.revision}
        written={stop.written}
        code={stop.code}
        keep={comments.keep}
        places={comments.places}
        pins={comments.pins}
        onLocated={comments.onLocated}
        handleRef={stop.handle}
        onHandle={stop.onHandle}
        onSeen={stop.onSeen}
      />
    </>
  )
}

/** An own stage without a page: its card with its component's panels. */
function OwnStage({ props, stop, place }: Part & { place: FactoryPlace }) {
  const { task, view, live, below } = props
  const text = stageText(props.markdown)
  const document = { leaveOut: IN_LINES, onProof: stop.setPoint, live }
  return (
    <StageCard
      task={task}
      view={view}
      place={place}
      kind={text?.kind}
      onOpenStage={props.onOpenStage}
      below={
        <>
          <ProofSection rows={stop.proof} onOpen={stop.setPoint} />
          {below}
        </>
      }
    >
      {text ? <StopDocument {...document} markdown={text.markdown} proof={[]} /> : null}
    </StageCard>
  )
}

/** Under the drawn page its results; without one, the document that says the same. */
function UnderPage({ props, stop }: Part) {
  const { drawn, editing } = stop
  const proof = stop.held ? [] : stop.proof
  // The variations stand in the page's place, also while the page behind them is read again.
  if (editing.aside) return null
  if (stop.shown !== null)
    return (
      <ProofSection
        rows={proof}
        locked={editing.on}
        onOpen={stop.setPoint}
        column={drawn?.column ?? null}
      />
    )
  const { task, view, instead, reading = false } = props
  const place = view.surface === "stage" && instead === undefined ? factoryPlace(view) : null
  // The card would stand beside a header that says its page is being drawn.
  const drawing = place !== null && drawsPage(task, stop.now)
  if (place !== null && !drawing && !reading)
    return <OwnStage props={props} stop={stop} place={place} />
  return (
    <InsteadOfPage
      reading={reading}
      empty={drawing || !stop.written}
      step={props.document?.step ?? props.view.step}
      working={stop.working}
    >
      <StopDocument
        markdown={props.markdown}
        // The checks stand under the result, in Behind this page.
        leaveOut={view.surface === "verify" ? [...IN_LINES, "Checks"] : IN_LINES}
        proof={proof}
        onProof={stop.setPoint}
        live={props.live}
      >
        {props.instead}
        {props.below}
      </StopDocument>
    </InsteadOfPage>
  )
}

/** The person's own answers, open under the Plan they approve: what it rests on is theirs to check. */
function YouDecided({ props, stop }: Part) {
  const { task, view, decided, live } = props
  if (view.surface !== "plan" || decided.length === 0 || stop.editing.aside) return null
  const column = stop.shown === null ? null : (stop.drawn?.column ?? null)
  return (
    <section
      className="stop-proof-section bh"
      data-testid="decided-with-you"
      aria-label="You decided"
      style={column === null ? undefined : { marginLeft: column.left, maxWidth: column.width }}
    >
      <h2>You decided</h2>
      <DecidedList
        rows={decided}
        taskId={task.id}
        who={agentInfo(task.session?.agent).name}
        live={live}
      />
    </section>
  )
}

function Dialogs({ props, stop }: Part) {
  const { task, live, api, host } = props
  const { page, proof, facts, point, setPoint } = stop
  return (
    <>
      {live !== undefined ? (
        <ProofDialog
          row={proof.find((row) => row.point === point) ?? null}
          live={live}
          onClose={() => setPoint(null)}
        />
      ) : null}
      {page !== null && api !== undefined ? (
        <StopCompare
          open={stop.beside === "compare"}
          page={page}
          stop={{ proof, facts }}
          title={stop.title}
          taskId={task.id}
          api={api}
          theme={host.theme}
          onClose={() => stop.setBeside(null)}
        />
      ) : null}
    </>
  )
}

export function StopPage(props: StopPageProps): ReactElement {
  const { task, view, frame } = props
  const stop = useStopPage(props)
  const { page, facts, proof, working, held, setBeside } = stop
  // The agents go on: what was proven of the code before says nothing now. It stays only beside a decision.
  const told = held && approvesOutside(task) ? null : facts
  const approved = view.surface === "verify" && finalApproved(task)
  const commentsOnly = stop.drawn?.editor?.commentsOnly === true
  useBarEditing(stop.editing.on ? editHint({ commentsOnly }) : null)
  return (
    <StageFrame
      {...frame}
      lines={
        <>
          {told === null ? null : (
            <StopFactsLine
              facts={told}
              proven={proof.length > 0}
              approved={approved}
              rechecking={view.surface === "verify" && reviewRechecking(task)}
              behind={factsPanels({ task, view, now: stop.now })}
            />
          )}
          <StopPageLines
            stop={props}
            proof={proof}
            comments={stop.comments}
            drawn={stop.drawn}
            working={working}
          />
        </>
      }
      tools={<Actions props={props} stop={stop} />}
      banner={
        <>
          {frame.banner}
          {props.above}
          <PageNotes
            page={held ? null : page}
            approved={approved}
            change={{
              compare: () => setBeside("compare"),
              code: (file) => openReviewWorkspace(task.id, { file }),
            }}
            retry={stop.retry}
            newer={stop.drawn?.newer ?? null}
          />
        </>
      }
    >
      <Drawn props={props} stop={stop} />
      <UnderPage props={props} stop={stop} />
      <YouDecided props={props} stop={stop} />
      {stop.editing.aside || held ? null : (
        <BehindPage column={stop.shown === null ? null : (stop.drawn?.column ?? null)} />
      )}
      <Dialogs props={props} stop={stop} />
    </StageFrame>
  )
}
