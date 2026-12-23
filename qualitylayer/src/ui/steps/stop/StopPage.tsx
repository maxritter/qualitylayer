// A stop: the page the agent drew for the person, or the same content as a plain document, under
// QualityLayer's own line of facts and the small buttons that stand in it. The decision itself stands in
// the task's header. One component for every stop of every factory and for a review.

import { ColumnsIcon, MessageSquarePlusIcon } from "lucide-react"
import { type ReactElement, type ReactNode, useCallback, useEffect, useRef, useState } from "react"
import { unopenedVersion } from "../../../core/stop/page-stamp.ts"
import type { StopPage as StopPageRecord, StopView } from "../../../core/stop/types.ts"
import type { Api, DocSections, TaskDetail } from "../../api.ts"
import type { ArtifactHostValue } from "../../artifact/ArtifactPreview.tsx"
import { useNow } from "../../hooks.ts"
import { LoadingState } from "../../kit/LoadingState.tsx"
import { agentInfo } from "../../model-core.ts"
import { OutlineButton } from "../../reader/DocOutline.tsx"
import { openReviewWorkspace } from "../../review-workspace/open.ts"
import { usePageCode } from "../../review-workspace/shown-code.ts"
import type { StepDocument } from "../../step-page/document.ts"
import { jumpTo } from "../../step-page/jump.ts"
import type { StepLive } from "../../step-page/live.ts"
import { bodyOf } from "../../step-page/sections.ts"
import { reviewOf } from "../plan/plan-reviews.ts"
import { stepIsWorking } from "../readiness.ts"
import { StageFrame, type StageFrameProps } from "../StageFrame.tsx"
import { StepQuiet } from "../StepQuiet.tsx"
import type { StageView } from "../stage-view.ts"
import { DrawnPage, type DrawnPageHandle } from "./DrawnPage.tsx"
import type { DecidedRow } from "./decided-rows.ts"
import { factsPanels } from "./facts-panels.tsx"
import { ProofDialog } from "./ProofDialog.tsx"
import { PROOF_ID, ProofSection, proofHeading } from "./ProofRows.tsx"
import { IN_LINES } from "./plain-document.ts"
import { planAmends } from "./plan-amends.ts"
import { planApproval } from "./plan-approval.ts"
import { ScreensLine } from "./ScreensLine.tsx"
import { StopCompare } from "./StopCompare.tsx"
import { StopDocument } from "./StopDocument.tsx"
import { StopFactsLine } from "./StopFactsLine.tsx"
import {
  AmendsLine,
  ageWords,
  CommentsLine,
  DecidedLine,
  OriginalLine,
  QuietLine,
  SecondOpinionLine,
  StopLines,
} from "./StopLines.tsx"
import type { ShownPage } from "./StopTools.tsx"
import { noteSeenPage } from "./seen-page.ts"
import { useStopComments } from "./use-stop-comments.ts"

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
  /** Copy and Export for what is on the screen: this version of the page, or the document. */
  tools?: (shown: ShownPage | null) => ReactNode
  /** What changed in the document's text since its last version, as a button of the line. */
  revisions?: ReactNode
  /** What stands above the page: the small-change choice, a pull request, Jira. */
  above?: ReactNode
  /** After the plain document: a factory's component panels. */
  below?: ReactNode
  /** Another drawing of what the stage wrote (a pull request review's drafts). */
  instead?: ReactNode
}

function useSecondOpinion(task: TaskDetail, sections: DocSections | null, live: boolean) {
  const written = sections?.sections.find((section) => section.title === "Reviews")?.markdown
  const run = task.helpers.find((helper) => helper.id === "review-plan")
  return {
    review: written === undefined ? null : reviewOf(bodyOf(written)),
    before: task.gate?.reviewedBefore === true,
    working: live,
    running: run === undefined ? undefined : run.state === "running",
  }
}

type SeeChange = { compare: () => void; code: (file: string | null) => void }

/** What View the change opens: the two pages beside each other, or the first file that moved since. */
function changeOf(page: StopPageRecord, open: SeeChange) {
  const label = "View the change"
  if (!page.changedSinceApproval) return { label, run: () => open.code(page.older?.[0] ?? null) }
  return page.compare ? { label, run: open.compare } : undefined
}

/** The page's own tools beside the title: Compare, Annotate, Copy and Export, its sections. */
function PageActions({
  page,
  drawn,
  outline,
  tools,
  onCompare,
}: {
  page: StopPageRecord | null
  drawn: DrawnPageHandle | null
  outline: readonly { text: string; run: () => boolean }[]
  tools: ReactNode
  /** Absent where earlier copies cannot be read. */
  onCompare: (() => void) | undefined
}) {
  return (
    <>
      {page?.compare && onCompare !== undefined ? (
        <button
          type="button"
          className="q-btn sm"
          data-testid="stop-compare-open"
          title="The page as you last saw it beside the page as it is now"
          onClick={onCompare}
        >
          <ColumnsIcon className="size-3.5" aria-hidden="true" />
          <span className="stop-word">Compare</span>
        </button>
      ) : null}
      {drawn?.annotate ? (
        <button
          type="button"
          className="q-btn sm"
          aria-pressed={drawn.annotate.on}
          data-testid="stop-annotate"
          title="Select anything on the page and say what should change"
          onClick={drawn.annotate.toggle}
        >
          <MessageSquarePlusIcon className="size-3.5" aria-hidden="true" />
          <span className="stop-word">Annotate</span>
        </button>
      ) : null}
      {tools}
      {page !== null && outline.length > 2 ? (
        <OutlineButton
          always
          path={page.file}
          entries={outline.map(({ text }, at) => ({
            level: 2,
            text,
            slug: String(at),
            key: String(at),
          }))}
          active={null}
          onJump={(slug) => outline[Number(slug)]?.run() ?? false}
        />
      ) : null}
    </>
  )
}

/** The page on the screen; null where the document stands there, also in place of one that did not open. */
const shownPage = (
  page: StopPageRecord | null,
  drawn: DrawnPageHandle | null,
  retry: (() => void) | null,
): ShownPage | null =>
  page === null || retry !== null ? null : { file: page.file, html: drawn?.html }

/** A version drawn while the person reads: it takes the page's place when they ask for it. */
function NewerVersion({ show }: { show: (() => void) | null }) {
  if (show === null) return null
  return (
    <div className="stop-newer" role="status">
      <span>A newer version of this page is here.</span>
      <button type="button" className="q-btn sm" onClick={show}>
        Newer version
      </button>
    </div>
  )
}

/**
 * What stands in front of the person, as their decision names it (seen-page.ts): no page, or the plain
 * document in place of one that could not be read. A page that opened names its own version.
 */
function usePageSeen(
  taskId: string,
  stop: string | undefined,
  { none, unopened }: { none: boolean; unopened: string | null },
) {
  const onSeen = useCallback(
    (version: string | null | undefined) => {
      if (stop !== undefined) noteSeenPage(taskId, stop, version)
    },
    [taskId, stop],
  )
  useEffect(() => {
    if (none) onSeen(null)
    else if (unopened !== null) onSeen(unopenedVersion(unopened))
  }, [none, unopened, onSeen])
  return onSeen
}

/** What stands where no page is: the plain document (`children`), once it is read and holds something. */
function InsteadOfPage({
  reading,
  empty,
  children,
  ...stage
}: {
  reading: boolean
  empty: boolean
  children: ReactNode
} & Parameters<typeof NothingYet>[0]) {
  if (reading) return <LoadingState kind="task" what="Opening the page" />
  return empty ? <NothingYet {...stage} /> : children
}

/** What the agent changed in an approved Plan. */
const amendsOf = (task: TaskDetail, surface: StageView["surface"]) =>
  surface === "plan" && planApproval(task).phase === "decided" ? planAmends(task.events) : []

/** The page's sections, its own and the rows under it. */
function outlineOf(drawn: DrawnPageHandle | null, proof: StopView["proof"]) {
  const headings = (drawn?.layout?.headings ?? []).flatMap(({ text, level }, at) =>
    level <= 2 ? [{ text, run: () => drawn?.jumpHeading(at) ?? false }] : [],
  )
  if (proof.length === 0) return headings
  const toProof = () => {
    jumpTo(PROOF_ID)
    return true
  }
  return [...headings, { text: proofHeading(proof), run: toProof }]
}

/** What the person should know before they read: how old the page is, or that it did not open. */
function PageNotes({
  page,
  working,
  change,
  retry,
  newer,
}: {
  page: StopPageRecord | null
  working: boolean
  change: SeeChange
  /** The document stands in for a page that did not open: reads the page again. */
  retry: (() => void) | null
  newer: (() => void) | null
}) {
  const age = page === null ? null : ageWords(page, working)
  return (
    <>
      {page !== null && age !== null ? (
        <QuietLine words={age} action={changeOf(page, change)} />
      ) : null}
      {retry !== null ? (
        <QuietLine
          words="The drawn page did not open. Here is the same as a document."
          action={{ label: "Try again", run: retry }}
        />
      ) : null}
      <NewerVersion show={newer} />
    </>
  )
}

/** A stop with neither a page nor a document. */
function NothingYet({ step, working }: { step: StageView["step"]; working: boolean }) {
  return (
    <StepQuiet
      step={step}
      kind={working ? "writing" : "draft"}
      heading={working ? "It opens here when it is ready" : "Nothing is written here yet"}
      line={
        working
          ? "The conversation shows what the agent does until then."
          : "The agent stopped before it wrote this down. Ask it to go on in the conversation."
      }
      back={null}
    />
  )
}

export function StopPage({
  task,
  view,
  frame,
  host,
  markdown,
  reading = false,
  document,
  sections,
  decided,
  live,
  api,
  reload,
  tools,
  revisions,
  above,
  below,
  instead,
}: StopPageProps): ReactElement {
  const { stop, surface } = view
  const page = stop?.page ?? null
  const facts = stop?.facts ?? null
  const proof = stop?.proof ?? []
  const closed = task.archived || task.stage === "shipped" || task.stage === "abandoned"
  const open = stop?.state === "open" && !closed
  const now = useNow(open, 30_000)
  const working = stepIsWorking(task, now)
  const [panel, setPanel] = useState<string | null>(null)
  const [point, setPoint] = useState<number | null>(null)
  const [comparing, setComparing] = useState(false)
  const handle = useRef<DrawnPageHandle | null>(null)
  const [, moved] = useState(0)
  const onHandle = useCallback(() => moved((n) => n + 1), [])
  const drawn = page !== null ? handle.current : null
  const written = markdown.trim() !== "" || instead !== undefined
  /** The page could not be read and the document stands in its place: reads the page again. */
  const retry = written ? (drawn?.failed ?? null) : null
  const onSeen = usePageSeen(task.id, stop?.stop, {
    none: page === null && !reading,
    unopened: page !== null && retry !== null ? page.revision : null,
  })
  const code = usePageCode(task.id, drawn?.layout?.code, (path) => handle.current?.showCode(path))
  const comments = useStopComments({
    task,
    file: page?.file ?? null,
    // The Plan's comments go to its planner at once, and a review ends in no decision to take them.
    waits: open && surface !== "plan" && surface !== "review",
    api,
    reload,
  })
  const second = useSecondOpinion(task, surface === "plan" ? sections : null, working)
  const title = `${task.title}, ${frame.title}`
  const counts = factsPanels({ task, view, now }, [panel, setPanel])
  return (
    <StageFrame
      {...frame}
      facts={
        facts === null ? undefined : (
          <StopFactsLine facts={facts} proof={proof} behind={counts.behind} />
        )
      }
      lines={
        <StopLines open={panel} show={setPanel}>
          {surface === "plan" ? (
            <OriginalLine task={task} api={api} agreement={document?.markdown ?? ""} />
          ) : null}
          <AmendsLine amends={amendsOf(task, surface)} />
          <SecondOpinionLine {...second} />
          {page === null ? revisions : null}
          <DecidedLine
            rows={decided}
            taskId={task.id}
            who={agentInfo(task.session?.agent).name}
            live={live}
          />
          {surface === "verify" ? (
            <ScreensLine
              taskId={task.id}
              api={api}
              live={live}
              reload={reload}
              proof={proof}
              evidence={task.evidence}
            />
          ) : null}
          <CommentsLine
            comments={comments.comments}
            held={comments.keep !== undefined}
            place={comments.place}
            onJump={(top) => drawn?.jump(top)}
            onRemove={comments.remove}
          />
          {counts.list}
        </StopLines>
      }
      actions={
        <>
          {frame.actions}
          <PageActions
            page={page}
            drawn={drawn}
            outline={outlineOf(drawn, proof)}
            tools={tools?.(shownPage(page, drawn, retry))}
            onCompare={api === undefined ? undefined : () => setComparing(true)}
          />
        </>
      }
      banner={
        <>
          {frame.banner}
          {above}
          <PageNotes
            page={page}
            working={working}
            change={{
              compare: () => setComparing(true),
              code: (file) => openReviewWorkspace(task.id, { file }),
            }}
            retry={retry}
            newer={drawn?.newer ?? null}
          />
        </>
      }
    >
      {page !== null ? (
        <DrawnPage
          key={`${task.id}:${page.file}`}
          host={host}
          file={page.file}
          title={title}
          signal={page.revision}
          written={written}
          code={code}
          keep={comments.keep}
          places={comments.places}
          pins={comments.pins}
          onLocated={comments.onLocated}
          handleRef={handle}
          onHandle={onHandle}
          onSeen={onSeen}
        />
      ) : null}
      {page !== null && retry === null ? (
        <ProofSection rows={proof} onOpen={setPoint} column={drawn?.column ?? null} />
      ) : (
        <InsteadOfPage
          reading={reading}
          empty={!written}
          step={document?.step ?? view.step}
          working={working}
        >
          <StopDocument
            markdown={markdown}
            leaveOut={IN_LINES}
            proof={proof}
            onProof={setPoint}
            live={live}
          >
            {instead}
            {below}
          </StopDocument>
        </InsteadOfPage>
      )}
      {live !== undefined ? (
        <ProofDialog
          row={proof.find((row) => row.point === point) ?? null}
          live={live}
          onClose={() => setPoint(null)}
        />
      ) : null}
      {page !== null && api !== undefined ? (
        <StopCompare
          open={comparing}
          page={page}
          stop={{ proof, facts }}
          title={title}
          taskId={task.id}
          api={api}
          theme={host.theme}
          onClose={() => setComparing(false)}
        />
      ) : null}
    </StageFrame>
  )
}
