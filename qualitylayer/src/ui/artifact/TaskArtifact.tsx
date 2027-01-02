// The artifact of a task open full size, where a mark opens the quick field, and which view is an
// artifact. The list of a task's artifacts, the Files tab and the choice between drafts of one page are
// next door (task-artifacts.ts, TaskArtifactsTab.tsx, DraftChoice.tsx). Kept apart from TaskView, which
// only places them.

import {
  type ComponentProps,
  useCallback,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useState,
} from "react"
import { createPortal } from "react-dom"
import { toast } from "sonner"
import { isArtifactDoc } from "../../core/artifact/format.ts"
import type { TaskCost } from "../../core/cost/labels.ts"
import { flowStepOf } from "../../core/flow.ts"
import type { Api, TaskDetail } from "../api.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import { closeQuickAsk, openQuickAsk, type QuickAskMark } from "../quick-ask/store.ts"
import { useAgentStatus } from "../shell/use-agent-status.ts"
import { useTurnData } from "../turn/actions.ts"
import { useArtifactMenus } from "./ArtifactMenus.tsx"
import { ArtifactPage, type ArtifactPageMark } from "./ArtifactPage.tsx"
import type { ArtifactBarParts } from "./ArtifactPageBar.tsx"
import { openPageOf } from "./artifact-folder-page.ts"
import type { ArtifactTell } from "./artifact-page-props.ts"
import { DraftChoice, useDraftChoice } from "./DraftChoice.tsx"
import type { ArtifactFeedbackAddress } from "./feedback-api.ts"
import { useReceived } from "./ReceivedPins.tsx"
import { versionOf } from "./received-places.ts"
import { artifactRequestDraft } from "./record-artifact-comment.ts"
import {
  draftFact,
  openArtifactInBrowser,
  resolveDraftBase,
  TaskArtifactMoreItems,
  TaskArtifactTopBar,
} from "./TaskArtifactHeader.tsx"
import { taskArtifactSender } from "./task-artifact-delivery.ts"
import type { TaskArtifactState } from "./task-artifacts.ts"
import { useTaskLasting } from "./task-lasting.ts"
import { useTaskArtifactPageData } from "./use-task-artifact-page.ts"

export { TaskArtifactsTab } from "./TaskArtifactsTab.tsx"
export { useTaskArtifacts } from "./task-artifacts.ts"

/** The artifact a view shows: `artifacts/<name>.html`, or a show-me page by its file name. */
export function artifactFileOfView(view: string): string | null {
  if (isArtifactDoc(view) && !view.startsWith("docs/")) return view
  if (/^show-me-[a-z0-9-]*\.html$/.test(view)) return `artifacts/${view}`
  return null
}

/** "Back to the Plan": how the bar names the step an artifact was opened from. */
export function backWords(label: string): string {
  return label === "Plan" ? "the Plan" : label
}

export function planningOver(task: { stage: string }): boolean {
  if (task.stage === "abandoned") return true
  const step = flowStepOf(task.stage)
  return step === "implement" || step === "verify"
}

type TaskArtifactViewProps = {
  api: Api
  task: TaskDetail
  state: TaskArtifactState
  chooseDraft?: (task: string, file: string) => void
  surface?: TaskSurfaceProps
  cost?: TaskCost | null
  file: string
  section?: string
  version: number
  back: { label: string; onClick: () => void }
  rail: { open: boolean; onToggle: () => void; cover: (hide: boolean) => void }
  fullScreen: boolean
  onFullScreen: (on: boolean) => void
  menu: { compact: boolean; onOpen: () => void } | null
  /** What the task's agent is told about a place on the page; absent where it takes no comments. */
  request?: (mark: ArtifactPageMark, title: string) => QuickAskMark
  reload: () => void
  onArtifactContext?: (address: ArtifactFeedbackAddress, title: string) => void
}

type PageProps = ComponentProps<typeof ArtifactPage>

/** Where Done sends the edits and comments: into the task's session, else to the agent's next read. */
function useTaskTell(
  { api, task, request, state, rail, reload }: TaskArtifactViewProps,
  { file, title }: { file: string; title: string },
): Pick<PageProps, "onMark" | "onUnmark" | "tell"> {
  const { name, state: now } = useAgentStatus(task, { api })
  const works = now !== "nobody"
  if (request === undefined || state.readOnly) return {}
  const show = () => {
    if (!rail.open) rail.onToggle()
  }
  const tell: ArtifactTell = {
    // Where nobody works yet, a comment waits for whoever does; edits alone start nobody.
    agentName: works ? name : "The agent",
    listening: works,
    request: (mark) => request(mark, title),
    send: taskArtifactSender({ api, id: task.id, file, listening: works, show, reload }),
  }
  return {
    tell,
    onMark: (mark) => {
      const ask = request(mark, title)
      const review = artifactRequestDraft(mark)
      openQuickAsk({ ...ask, send: (draft) => tell.send(draft, [review(draft)]) })
    },
    onUnmark: () => closeQuickAsk(),
  }
}

/** The viewer's rename, copy and delete on this task's artifact, and what follows each change. */
function usePageManager(props: TaskArtifactViewProps, removed: boolean): PageProps["manager"] {
  const { api, state, file, reload, back, surface } = props
  const [renaming, setRenaming] = useState<string>()
  const moving = renaming === file
  if (renaming && !moving) setRenaming(undefined)
  // The Files menu or another window can remove the draft while its viewer stays open.
  const leaveRemoved = useEffectEvent(back.onClick)
  useLayoutEffect(() => {
    if (removed && !moving) leaveRemoved()
  }, [removed, moving])
  return {
    api,
    where: state.where,
    file,
    readOnly: state.readOnly,
    archived: props.task.archived === true,
    onRenaming: (pending) => setRenaming(pending ? file : undefined),
    onChanged: (next, deleted) => {
      reload()
      state.list.reload()
      if (deleted) back.onClick()
      else if (next !== file) surface?.onOpen(next)
    },
  }
}

/** Before the draft shows: it is still looked for, or the person says which one they mean. */
function DraftWait({
  choice,
  onOpenBase,
}: {
  choice: ReturnType<typeof useDraftChoice>["choice"]
  onOpenBase: () => void
}) {
  if (choice) return <DraftChoice {...choice} onOpenBase={onOpenBase} />
  return (
    <p role="status" className="p-5 text-muted-foreground">
      Loading draft…
    </p>
  )
}

/** The Library's page the draft builds on, to compare it with. */
function useCompareBase(
  api: Api,
  base: ReturnType<typeof resolveDraftBase>["base"],
  on: string | undefined,
) {
  const { artifact, owner } = base ?? {}
  return useMemo(() => {
    const page = artifact?.pages.find((each) => each.page === on) ?? artifact?.pages[0]
    if (!artifact || !owner || !page) return undefined
    const library = { scope: "project" as const, id: owner }
    return { label: artifact.title, load: () => api.artifactPage(library, page.file) }
  }, [api, artifact, owner, on])
}

export function TaskArtifactView(props: TaskArtifactViewProps) {
  const { api, task, state, file, version, back, surface } = props
  useTurnData(task, api, version)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const { artifact, html, title, selectedFile, setSelectedPage, removed } = useTaskArtifactPageData(
    { api, task, state, file, version, onArtifactContext: props.onArtifactContext },
  )
  const manager = usePageManager(props, removed)
  const loadBoard = useCallback(
    (name: string) => api.artifactPage({ scope: "task", id: task.id }, name),
    [api, task.id],
  )
  const lasting = useTaskLasting(api, task.project)
  const drafts = state.list.data?.task ?? []
  const menus = useArtifactMenus({
    api,
    task,
    where: state.where,
    drafts,
    lasting,
    readOnly: state.readOnly,
    current: file,
    onOpen: state.open ?? (() => undefined),
    onRenaming: manager?.onRenaming,
    reload: state.list.reload,
  })
  const { line, base } = resolveDraftBase(artifact, lasting, task)
  const { resolving, choice } = useDraftChoice({
    task,
    file,
    artifact,
    base: base?.artifact,
    list: state.list,
    lasting,
    chooseDraft: props.chooseDraft,
  })
  const compareBase = useCompareBase(api, base, artifact?.draftOn?.page)
  const openBase = () => {
    if (base !== null) menus.openInLibrary(base.owner, base.artifact, artifact?.draftOn?.page)
  }
  const ownItems = (
    <>
      {TaskArtifactMoreItems({
        artifact,
        base,
        deletedBase: line?.state === "deleted",
        readOnly: state.readOnly,
        onOpenBase: openBase,
        onKeep: menus.keep,
      })}
      {menus.viewerItems}
    </>
  )
  const received = useReceived(removed ? null : { where: state.where, file }, {
    page: openPageOf(artifact?.pages, selectedFile),
    version: versionOf(artifact),
  })
  const told = useTaskTell(props, { file: selectedFile, title })
  /** The task's rows stand above the page and its sidebar; the page fills them from where its state is. */
  const rows = (parts: ArtifactBarParts | null) =>
    surface && host ? createPortal(bar(parts, surface), host) : null
  const bar = (parts: ArtifactBarParts | null, shown: TaskSurfaceProps) => (
    <TaskArtifactTopBar
      surface={shown}
      task={task}
      planWorkspace={task.stage === "plan"}
      cost={props.cost}
      menu={props.menu}
      panel={props.rail}
      back={back}
      title={title}
      parts={parts}
      ownItems={ownItems}
    />
  )
  const page = () => (
    <ArtifactPage
      section={props.section}
      manager={manager}
      compareBase={compareBase}
      place={task.title}
      taskPanel={{ open: props.rail.open, onToggle: () => props.rail.cover(props.rail.open) }}
      collection={{
        artifacts: drafts,
        load: loadBoard,
        onOpen: (next) => surface?.onOpen(next.file),
      }}
      loadPage={loadBoard}
      onPageChange={setSelectedPage}
      title={title}
      readOnly={state.readOnly}
      artifact={artifact}
      html={html.data}
      error={html.data === null ? (html.error?.message ?? null) : null}
      back={back}
      menu={props.menu}
      {...(surface ? { bar: (parts) => rows(parts) } : {})}
      facts={draftFact(line, title, base, openBase)}
      {...told}
      {...(received ? { received } : {})}
      onOpenBrowser={(location) =>
        openArtifactInBrowser(api, state.where, selectedFile, location, (msg) => toast.error(msg))
      }
      fullScreen={props.fullScreen}
      onFullScreen={props.onFullScreen}
      ownItems={ownItems}
    />
  )
  const main = (
    <main className="@container ir-artifact-workspace flex min-h-0 min-w-0 flex-col">
      {!resolving && !choice ? (
        page()
      ) : (
        <>
          {rows(null)}
          <DraftWait choice={resolving ? null : choice} onOpenBase={openBase} />
        </>
      )}
      {menus.node}
    </main>
  )
  if (!surface) return main
  return (
    <>
      <div ref={setHost} className="tb-bars-place contents" />
      {main}
    </>
  )
}
