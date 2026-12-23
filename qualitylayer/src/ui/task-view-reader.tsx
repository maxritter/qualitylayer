import type { ReactNode } from "react"
import { OriginalFrame } from "./adoption/OriginalPage.tsx"
import type { ContextDraftTarget } from "./agent-window/conversation/context-draft.ts"
import type { Api, Evidence, TaskDetail } from "./api.ts"
import { ArtifactHostProvider } from "./artifact/ArtifactPreview.tsx"
import type { useTaskArtifacts } from "./artifact/TaskArtifact.tsx"
import type { ClipboardCopy } from "./clipboard.ts"
import { defaultDoc, fileOf } from "./model.ts"
import { checksForAgent } from "./reader/check-record.ts"
import { OutlineButton, OutlineColumn, type OutlineEntry } from "./reader/DocOutline.tsx"
import { DocReader, type ReaderMark } from "./reader/DocReader.tsx"
import { ReaderBar } from "./sidebar/ReaderBar.tsx"
import type { DerivedTaskViewState } from "./task-view-derived.ts"

type TaskFile = TaskDetail["files"][number]
type DocContent = Awaited<ReturnType<Api["doc"]>>

export type TaskDocReaderState = {
  markdown: string | undefined
  fileRole: TaskFile["role"] | undefined
  outline: OutlineEntry[]
  dimmed: ReadonlySet<string> | undefined
  scroller: HTMLDivElement | null
  setScroller: (el: HTMLDivElement | null) => void
  activeSection: string | null
  jumpTo: (slug: string) => void
  jumpHere: { view: string; at: string; n: number } | null
}

type BuildDocReadersOpts = {
  task: TaskDetail
  view: string
  at?: string
  isDoc: boolean
  readsFile: boolean
  readsPlanReview: boolean
  fileInView: TaskFile | undefined
  contentData: DocContent | null
  derived: DerivedTaskViewState
  docState: TaskDocReaderState
  artifacts: ReturnType<typeof useTaskArtifacts>
  api: Api
  theme: string
  forAgent: string | undefined
  loadArtifact: (name: string) => Promise<string>
  loadEvidence: (name: string) => Promise<Evidence>
  markTarget: ContextDraftTarget | null
  markPassage: (mark: ReaderMark) => void
  back: { quote: string; key: number } | null
  open: (next: string) => void
  onCopy: ClipboardCopy
}

function buildSectionTools(opts: {
  isDoc: boolean
  hasContent: boolean
  outline: OutlineEntry[]
  activeSection: string | null
  jumpTo: (slug: string) => void
  docPath: string
  planPage: boolean
  readsFile: boolean
}): ReactNode {
  const { isDoc, hasContent, outline, activeSection, jumpTo, docPath, planPage, readsFile } = opts
  if (!isDoc || !hasContent) return null
  if (outline.length > 0) {
    return <OutlineButton entries={outline} active={activeSection} onJump={jumpTo} path={docPath} />
  }
  if (planPage || readsFile) return null
  return (
    <span
      className="min-w-0 flex-1 truncate text-right font-mono text-[11.5px] text-muted-foreground"
      data-testid="doc-path"
    >
      {docPath}
    </span>
  )
}

function buildDocReaderNode(opts: BuildDocReadersOpts, sectionTools: ReactNode): ReactNode {
  const {
    task,
    view,
    at,
    isDoc,
    contentData,
    derived,
    docState,
    artifacts,
    api,
    theme,
    forAgent,
    loadArtifact,
    loadEvidence,
    markTarget,
    markPassage,
    back,
  } = opts
  if (!isDoc || contentData === null) return null
  if (view === "original-plan.html" && task.original?.file === view)
    return <OriginalFrame html={contentData.markdown} inline />
  const isPlanFile = view === fileOf(task, "plan")
  const stepFile =
    docState.fileRole !== undefined
      ? {
          step: docState.fileRole,
          task: task.slug,
          load: (name: string) => api.doc(task.id, name).then((read) => read.markdown),
          loadChecks: checksForAgent(api, task.id, docState.fileRole),
        }
      : undefined
  return (
    <ArtifactHostProvider value={artifacts.host}>
      <DocReader
        key={`${task.id}:${task.created}:${view}`}
        markdown={contentData.markdown ?? ""}
        exportFile={api.exportFile}
        loadEvidence={loadEvidence}
        planExport={(task.type === "feature" || task.type === "bugfix") && isPlanFile}
        unfolded
        {...(docState.dimmed !== undefined ? { dimmed: docState.dimmed } : {})}
        {...(forAgent !== undefined && isPlanFile ? { forAgent } : {})}
        {...(stepFile !== undefined ? { stepFile } : {})}
        {...(sectionTools !== null ? { tools: sectionTools } : {})}
        theme={theme}
        loadArtifact={loadArtifact}
        {...(!derived.closed && markTarget !== null
          ? { onMark: (mark: ReaderMark) => markPassage(mark) }
          : {})}
        {...(back !== null ? { back } : {})}
        at={docState.jumpHere?.at ?? at}
        jumpKey={docState.jumpHere?.n}
      />
    </ArtifactHostProvider>
  )
}

function buildReaderBarNode(opts: BuildDocReadersOpts): ReactNode {
  const { task, view, readsFile, readsPlanReview, fileInView, derived, api, open, onCopy } = opts
  if (derived.unopened !== undefined || !readsFile || (readsPlanReview && derived.showStepActions))
    return null
  return (
    <ReaderBar
      detail={task}
      name={view}
      {...(fileInView !== undefined ? { file: fileInView } : {})}
      back={{
        label: readsPlanReview ? "Plan" : (derived.backTab?.label ?? "the task"),
        onClick: () =>
          open(readsPlanReview ? fileOf(task, "plan") : (derived.backTab?.key ?? defaultDoc(task))),
      }}
      api={api}
      onCopy={onCopy}
    />
  )
}

export function buildTaskDocReaders(opts: BuildDocReadersOpts) {
  const { task, view, isDoc, readsFile, contentData, derived, docState } = opts
  const docPath = `docs/plans/${task.slug}/${view}`
  const sectionTools = buildSectionTools({
    isDoc,
    hasContent: contentData !== null,
    outline: docState.outline,
    activeSection: docState.activeSection,
    jumpTo: docState.jumpTo,
    docPath,
    planPage: derived.planPage,
    readsFile,
  })
  const reader = buildDocReaderNode(opts, sectionTools)
  const outlinedReader =
    reader !== null && docState.outline.length > 0 ? (
      <div className="doc-with-outline">
        <div className="doc-main">{reader}</div>
        <OutlineColumn
          entries={docState.outline}
          active={docState.activeSection}
          onJump={docState.jumpTo}
        />
      </div>
    ) : (
      reader
    )
  const readerBar = buildReaderBarNode(opts)
  return { reader, outlinedReader, readerBar }
}
