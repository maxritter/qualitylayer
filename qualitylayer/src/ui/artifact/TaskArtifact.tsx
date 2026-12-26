// The artifact of a task open full size, where a mark opens the quick field, and which view is an
// artifact. The list of a task's artifacts, the Files tab and the choice between drafts of one page are
// next door (task-artifacts.ts, TaskArtifactsTab.tsx, DraftChoice.tsx). Kept apart from TaskView, which
// only places them.

import {
  type ComponentProps,
  type ReactNode,
  useCallback,
  useEffectEvent,
  useLayoutEffect,
  useState,
} from "react"
import { toast } from "sonner"
import { isArtifactDoc } from "../../core/artifact/format.ts"
import type { TaskCost } from "../../core/cost/labels.ts"
import { flowStepOf } from "../../core/flow.ts"
import type { Api, TaskDetail } from "../api.ts"
import { PLAN_TURN_READY } from "../docs/PlanTurn.tsx"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import { closeQuickAsk } from "../quick-ask/store.ts"
import { AgentChip } from "../shell/AgentChip.tsx"
import { useTurnData } from "../turn/actions.ts"
import { useArtifactMenus } from "./ArtifactMenus.tsx"
import { ArtifactPage, type ArtifactPageMark } from "./ArtifactPage.tsx"
import { DraftChoice, useDraftChoice } from "./DraftChoice.tsx"
import type { ArtifactFeedbackAddress } from "./feedback-api.ts"
import {
  DraftRelationBadge,
  openArtifactInBrowser,
  resolveDraftBase,
  TaskArtifactMoreItems,
  TaskArtifactTopBar,
} from "./TaskArtifactHeader.tsx"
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
  topBar?: HTMLElement | null
  file: string
  section?: string
  version: number
  back: { label: string; onClick: () => void }
  status: ReactNode
  rail: { open: boolean; onToggle: () => void; what?: string }
  fullScreen: boolean
  onFullScreen: (on: boolean) => void
  menu: { compact: boolean; onOpen: () => void } | null
  compact: boolean
  onMark?: (mark: ArtifactPageMark, title: string) => void
  reload: () => void
  onArtifactContext?: (address: ArtifactFeedbackAddress, title: string) => void
}

type PageProps = ComponentProps<typeof ArtifactPage>

/** What the viewer's own bar carries: next to a task's header most of it stands in that header. */
function pageChrome(
  { surface, back, status, rail, menu, compact }: TaskArtifactViewProps,
  bar: HTMLElement | null,
): Pick<PageProps, "back" | "status" | "rail" | "menu" | "toolbarHost" | "inHeader"> {
  if (!surface) return { back, status, rail, menu }
  const place = compact ? {} : { toolbarHost: bar, inHeader: true }
  return { back: { ...back, labelled: true }, menu: null, ...place }
}

/** Annotate on the page; a closed task takes no marks. */
function markProps(
  { onMark, state }: TaskArtifactViewProps,
  title: string,
): Pick<PageProps, "onMark" | "onUnmark"> {
  if (!onMark || state.readOnly) return {}
  return { onMark: (mark) => onMark(mark, title), onUnmark: () => closeQuickAsk() }
}

/** The viewer's rename, copy and delete on this task's artifact, and what follows each change. */
function pageManager(props: TaskArtifactViewProps): PageProps["manager"] {
  const { api, state, file, reload, back, surface } = props
  return {
    api,
    where: state.where,
    file,
    readOnly: state.readOnly,
    onChanged: (next, deleted) => {
      reload()
      state.list.reload()
      if (deleted) back.onClick()
      else if (next !== file) surface?.onOpen(next)
    },
  }
}

export function TaskArtifactView(props: TaskArtifactViewProps) {
  const { api, task, state, file, version, back, surface, compact } = props
  useTurnData(task, api, version)
  const [bar, setBar] = useState<HTMLElement | null>(null)
  const { artifact, html, title, selectedFile, setSelectedPage, removed } = useTaskArtifactPageData(
    { api, task, state, file, version, onArtifactContext: props.onArtifactContext },
  )
  // The Files menu or another window can remove the draft while its viewer stays open.
  const leaveRemoved = useEffectEvent(back.onClick)
  useLayoutEffect(() => {
    if (removed) leaveRemoved()
  }, [removed])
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
  const openBase = () => {
    if (base !== null) menus.openInLibrary(base.owner, base.artifact, artifact?.draftOn?.page)
  }
  const page = () => (
    <ArtifactPage
      section={props.section}
      manager={pageManager(props)}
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
      {...pageChrome(props, bar)}
      relation={<DraftRelationBadge line={line} title={title} base={base} onOpenBase={openBase} />}
      {...markProps(props, title)}
      onOpenBrowser={(location) =>
        openArtifactInBrowser(api, state.where, selectedFile, location, (msg) => toast.error(msg))
      }
      fullScreen={props.fullScreen}
      onFullScreen={props.onFullScreen}
      compact={compact}
      moreItems={
        <>
          {menus.viewerItems}
          {TaskArtifactMoreItems({
            artifact,
            base,
            deletedBase: line?.state === "deleted",
            readOnly: state.readOnly,
            onOpenBase: openBase,
            onKeep: menus.keep,
          })}
        </>
      }
    />
  )
  const body = () => {
    if (resolving)
      return (
        <p role="status" className="p-5 text-muted-foreground">
          Loading draft…
        </p>
      )
    return choice ? <DraftChoice {...choice} onOpenBase={openBase} /> : page()
  }
  const main = (
    <main className="@container ir-artifact-workspace flex min-h-0 min-w-0 flex-col">
      {body()}
      {menus.node}
    </main>
  )
  if (!surface) return main
  return (
    <>
      <TaskArtifactTopBar
        surface={surface}
        task={task}
        planWorkspace={PLAN_TURN_READY && task.stage === "plan"}
        cost={props.cost}
        compact={compact}
        menu={props.menu}
        agentStatus={<AgentChip task={task} api={api} onCopy={surface.onCopy} />}
        rail={props.rail}
        topBar={props.topBar}
        back={back}
        setBar={setBar}
      />
      {main}
    </>
  )
}
