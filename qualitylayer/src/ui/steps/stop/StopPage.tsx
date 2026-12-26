// A stop: the page the agent drew for the person, or the same content as a plain document, under
// QualityLayer's own line of facts and the small buttons that stand in it. The decision itself stands in
// the task's header. One component for every stop of every factory and for a review.

import type { ReactElement, ReactNode } from "react"
import type { Api, DocSections, TaskDetail } from "../../api.ts"
import type { ArtifactHostValue } from "../../artifact/ArtifactPreview.tsx"
import { openReviewWorkspace } from "../../review-workspace/open.ts"
import type { StepDocument } from "../../step-page/document.ts"
import type { StepLive } from "../../step-page/live.ts"
import { StageFrame, type StageFrameProps } from "../StageFrame.tsx"
import type { StageView } from "../stage-view.ts"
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
import { StopPageLines } from "./StopPageLines.tsx"
import type { DrawTools, ShownPage } from "./StopTools.tsx"
import { type StopOnScreen, useStopPage } from "./use-stop-page.ts"

export type StopPageProps = {
  task: TaskDetail
  view: StageView
  /** The stage's header; the facts and the page's own tools are added here. */
  frame: Omit<StageFrameProps, "children" | "facts" | "lines" | "title"> & { title: string }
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
  /** What this stage read from Memory and saved there. */
  memory?: ReactNode
  /** What changed in the document's text since its last version, as a button of the line. */
  revisions?: ReactNode
  /** What stands above the page: the small-change choice, a pull request, Jira. */
  above?: ReactNode
  /** After the plain document: a factory's component panels. */
  below?: ReactNode
  /** Another drawing of what the stage wrote (a pull request review's drafts). */
  instead?: ReactNode
}

type Part = { props: StopPageProps; stop: StopOnScreen }

const noTools = (_shown: ShownPage | null, draw: DrawTools) => draw({ copy: null, share: null })

function Actions({ props, stop }: Part) {
  const { frame, tools = noTools, memory, api } = props
  const { page, drawn, editing, manager, setBeside } = stop
  return (
    <>
      {editing.on ? null : frame.actions}
      {tools(stop.shown, (parts) => (
        <PageActions
          page={page}
          drawn={drawn}
          outline={stop.outline}
          memory={memory}
          tools={parts}
          variations={editing.variations.count}
          onCompare={api === undefined ? undefined : () => setBeside("compare")}
          onSource={manager?.api.artifactMutate ? () => setBeside("source") : undefined}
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
        drawn={stop.drawn}
        manager={stop.manager}
        host={host}
        title={stop.title}
        sourcing={stop.beside === "source"}
        onSourced={() => stop.setBeside(null)}
        onCount={editing.variations.setCount}
      />
      <DrawnPage
        key={`${task.id}:${page.file}`}
        task={task.id}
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

/** Under the drawn page its results; without one, the document that says the same. */
function UnderPage({ props, stop }: Part) {
  const { proof, drawn, editing } = stop
  if (stop.shown !== null)
    return editing.aside ? null : (
      <ProofSection
        rows={proof}
        locked={editing.on}
        onOpen={stop.setPoint}
        column={drawn?.column ?? null}
      />
    )
  return (
    <InsteadOfPage
      reading={props.reading ?? false}
      empty={!stop.written}
      step={props.document?.step ?? props.view.step}
      working={stop.working}
    >
      <StopDocument
        markdown={props.markdown}
        leaveOut={IN_LINES}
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
  const { page, facts, proof, working, panel, setPanel, setBeside } = stop
  const counts = factsPanels({ task, view, now: stop.now }, [panel, setPanel])
  return (
    <StageFrame
      {...frame}
      facts={
        facts === null ? undefined : (
          <StopFactsLine facts={facts} proof={proof} behind={counts.behind} />
        )
      }
      branch={view.surface === "verify" ? (task.branch ?? undefined) : undefined}
      lines={
        <StopPageLines
          stop={props}
          proof={proof}
          comments={stop.comments}
          drawn={stop.drawn}
          working={working}
          panel={panel}
          show={setPanel}
          counts={counts.list}
        />
      }
      actions={<Actions props={props} stop={stop} />}
      banner={
        <>
          {frame.banner}
          {props.above}
          <PageNotes
            page={page}
            working={working}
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
      <Dialogs props={props} stop={stop} />
    </StageFrame>
  )
}
