import type { ReactNode } from "react"
import { toast } from "sonner"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Toaster } from "@/components/ui/sonner"
import type { DefaultsAgent } from "../core/config-values.ts"
import type { LookPatch, ProjectLooks } from "../core/project-look.ts"
import type { OpenedShare } from "../core/share/types.ts"
import type { Api, Project, TaskSummary } from "./api.ts"
import { factoryApi } from "./api-factories.ts"
import type { FactoryStart, useNewTaskControls } from "./app-workspace.ts"
import { FeedbackSheet, type FeedbackStart } from "./FeedbackSheet.tsx"
import type { Route } from "./hooks.ts"
import { CommandBox } from "./kit/CommandBox.tsx"
import type { useCommandApp } from "./kit/use-command-app.ts"
import type { TaskFilter } from "./model.ts"
import { NewTask } from "./NewTask.tsx"
import { type NewTaskCard, projectFolderApiFor } from "./new-task-card.ts"
import { OpenSharedDialog } from "./open-shared/OpenSharedDialog.tsx"
import type { useOptionalRuns } from "./run-context.tsx"
import { WorkspaceResize } from "./shell/WorkspaceResize.tsx"
import { AddProject } from "./sidebar/AddProject.tsx"
import type { LookApi } from "./sidebar/look-api.ts"
import type { NewKind } from "./sidebar/NewMenu.tsx"
import type { Updates } from "./Updates.tsx"

const loadBuiltinFactories = async () => (await factoryApi.list("builtin")).factories

export type AppOverlaysProps = {
  api: Api
  compact: boolean
  navOpen: boolean
  setNav: (v: "auto" | "open" | "closed") => void
  navToggle: React.RefObject<HTMLButtonElement | null>
  sidebar: ReactNode
  commandApp: ReturnType<typeof useCommandApp>
  allTasks: TaskSummary[]
  allProjects: Project[]
  go: (route: Route) => void
  filter: TaskFilter
  setFilter: (patch: Partial<TaskFilter>) => void
  startFeedback: (request?: Partial<FeedbackStart>) => void
  theme: "light" | "dark"
  toggleTheme: () => void
  loadTaskFiles: (id: string) => Promise<import("./kit/command-files.ts").FileEntry[]>
  feedback: FeedbackStart | null
  setFeedback: (v: FeedbackStart | null) => void
  updates: Updates
  newTask: boolean
  newTaskAfterNav: boolean
  setNewTaskAfterNav: (v: boolean) => void
  newTaskProject: string
  /** The project of the page behind the card. */
  pageProject: string | undefined
  reloadProjects: () => void
  newTaskAgent: DefaultsAgent | null
  newTaskKind: NewKind | undefined
  newTaskFactory: FactoryStart | null
  /** Open shared, and the page it handed to New task. */
  shared: Pick<
    ReturnType<typeof useNewTaskControls>,
    | "sharedAsk"
    | "closeShared"
    | "openShared"
    | "openNewTaskFromShared"
    | "backToShared"
    | "newTaskShared"
    | "newTaskAnchor"
  >
  /** The card's shared half; null until the settings are read. */
  newTaskCard: NewTaskCard | null
  runs: ReturnType<typeof useOptionalRuns>
  adding: HTMLElement | null
  setAdding: (v: HTMLElement | null) => void
  looksNow: React.RefObject<ProjectLooks>
  lookApi: LookApi
  setLooks: (looks: ProjectLooks) => void
  taskMenuNode: ReactNode
  pointMenu: ReactNode
}

/** The page of what was opened: its artifact, its task's design, or the task at Plan. */
function openedRoute(opened: OpenedShare): Route {
  if (opened.kind === "task") return { view: "task", id: opened.task, doc: null }
  return opened.task === undefined
    ? { view: "artifact", project: opened.project, file: opened.file }
    : { view: "task", id: opened.task, doc: opened.file }
}

function AppNewTaskAndProjectOverlays({
  p,
  folderApi,
}: {
  p: AppOverlaysProps
  folderApi: ReturnType<typeof projectFolderApiFor>
}) {
  // The + on a project names it. Otherwise an unfinished request keeps the project chosen for it, and a
  // fresh card starts in the project of the page behind it.
  const card = p.newTaskCard
  const kept = card?.prompt.trim() && card.selectedTarget
  const here = kept ? undefined : p.allProjects.find(({ id }) => id === p.pageProject)?.id
  return (
    <>
      {p.newTask && !p.newTaskAfterNav && card !== null ? (
        <NewTask
          key={p.newTaskProject}
          {...card}
          project={p.newTaskProject || here}
          initialAgent={p.newTaskAgent}
          initialKind={p.newTaskKind}
          initialFactory={p.newTaskFactory}
          initialShared={p.shared.newTaskShared}
          {...(p.shared.newTaskShared ? { onBackToShared: p.shared.backToShared } : {})}
        />
      ) : null}
      {p.shared.sharedAsk !== null && !p.newTaskAfterNav ? (
        <OpenSharedDialog
          {...p.shared.sharedAsk}
          project={p.shared.sharedAsk.project || p.pageProject || card?.selectedTarget?.project.id}
          projects={p.allProjects}
          folderApi={folderApi}
          canChoose={p.runs?.support?.canConfigure === true}
          anchor={p.shared.newTaskAnchor}
          onStart={p.shared.openNewTaskFromShared}
          onOpened={(opened) => {
            p.shared.closeShared()
            p.go(openedRoute(opened))
          }}
          onClose={p.shared.closeShared}
        />
      ) : null}
      {p.adding !== null ? (
        <AddProject
          projects={p.allProjects}
          folderApi={folderApi}
          canChoose={p.runs?.support?.canConfigure === true}
          anchor={p.adding}
          compact={p.compact}
          onClose={() => p.setAdding(null)}
          onAdd={async (added, chosen) => {
            const shownAs = chosen.label ?? added.name
            const patch: LookPatch = {
              color: chosen.color,
              label: chosen.label,
              ...(p.looksNow.current.projects[added.id]?.hidden === true ? { hidden: false } : {}),
            }
            p.setLooks(await p.lookApi.setLook(added.id, patch))
            p.reloadProjects()
            p.setAdding(null)
            toast.success(`Added ${shownAs}`)
          }}
        />
      ) : null}
    </>
  )
}

export function AppOverlays(p: AppOverlaysProps) {
  const folderApi = projectFolderApiFor(p.api)
  return (
    <>
      {p.compact ? (
        <Dialog open={p.navOpen} onOpenChange={(next) => p.setNav(next ? "open" : "closed")}>
          <DialogContent
            className="top-0 left-0 flex h-full w-[min(88vw,320px)] max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 sm:max-w-none [&>aside]:flex-1"
            showCloseButton={false}
            finalFocus={() => {
              if (p.newTaskAfterNav) {
                p.setNewTaskAfterNav(false)
                return false
              }
              return p.navToggle.current
            }}
          >
            <DialogTitle className="sr-only">Tasks</DialogTitle>
            <DialogDescription className="sr-only">
              Choose a task, filter the workspace, or change your appearance.
            </DialogDescription>
            {p.sidebar}
          </DialogContent>
        </Dialog>
      ) : null}
      <CommandBox
        {...p.commandApp.box}
        tasks={p.allTasks}
        projects={p.allProjects}
        onSearch={(q) => p.api.find(q)}
        go={p.go}
        filter={p.filter}
        onFilter={p.setFilter}
        onFeedback={() => p.startFeedback()}
        theme={p.theme}
        onToggleTheme={p.toggleTheme}
        loadFiles={p.loadTaskFiles}
        loadFactories={loadBuiltinFactories}
      />
      <WorkspaceResize />
      <FeedbackSheet
        api={p.api}
        open={p.feedback !== null}
        onOpenChange={(next) => {
          if (!next) p.setFeedback(null)
        }}
        start={p.feedback ?? { kind: "bug" }}
        update={
          p.updates.note
            ? {
                ...p.updates.note,
                restart: () => {
                  p.setFeedback(null)
                  p.updates.note?.restart()
                },
              }
            : null
        }
      />
      <AppNewTaskAndProjectOverlays p={p} folderApi={folderApi} />
      {p.updates.sheet}
      {p.taskMenuNode}
      {p.pointMenu}
      <Toaster theme={p.theme} position="bottom-center" />
    </>
  )
}
