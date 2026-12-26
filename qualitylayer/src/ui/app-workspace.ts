import { useCallback, useEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import type { DefaultsAgent } from "../core/config-values.ts"
import type { Config, TaskDetail, TaskSummary } from "./api.ts"
import type { ArtifactFeedbackAddress } from "./artifact/feedback-api.ts"
import { useFollowUp } from "./follow-up.ts"
import type { Route } from "./hooks.ts"
import type { NewTaskDraft } from "./new-task-state.ts"
import type { SharedPlan } from "./open-shared/OpenSharedDialog.tsx"
import type { ProjectTarget } from "./ProjectPicker.tsx"
import type { NewKind, NewPick } from "./sidebar/NewMenu.tsx"

/** What Open shared starts with: the project it was opened in, a file dropped there or a pasted link. */
export type OpenSharedAsk = { project?: string; start?: { file: File } | { text: string } }

/** The project of the page the person is on: New task opened from it starts there. */
export function pageProject(
  route: Route,
  tasks: readonly TaskSummary[],
  filter: string,
): string | undefined {
  if (route.view === "task") return tasks.find((task) => task.id === route.id)?.project
  if (route.view === "board" && route.all) return undefined
  const named = "project" in route ? route.project : undefined
  return named || filter || undefined
}

// The tour never starts by itself (Max, 19 December 2026): first-run Home's Show me around starts it.

/** What a factory's page asks New task for: that factory chosen, in the repository the page shows. */
export type FactoryStart = {
  id: string
  name: string
  kind: "task" | "review"
  taskTypes?: readonly ("feature" | "bugfix")[]
  projectId?: string
}

export function useNewTaskControls(opts: {
  compact: boolean
  nav: "auto" | "open" | "closed"
  setNav: (next: "auto" | "open" | "closed") => void
}) {
  const { compact, nav, setNav } = opts
  const [newTask, setNewTask] = useState(false)
  const [newTaskAfterNav, setNewTaskAfterNav] = useState(false)
  const [newTaskDraft, setNewTaskDraft] = useState("")
  const [newTaskLaunchDraft, setNewTaskLaunchDraft] = useState<NewTaskDraft | null>(null)
  const [newTaskAgent, setNewTaskAgent] = useState<DefaultsAgent | null>(null)
  const [newTaskKind, setNewTaskKind] = useState<NewKind | undefined>(undefined)
  const [newTaskTarget, setNewTaskTarget] = useState<ProjectTarget | null>(null)
  const [newTaskFactory, setNewTaskFactory] = useState<FactoryStart | null>(null)
  const newTaskAnchor = useRef<HTMLElement | null>(null)
  const [newTaskProject, setNewTaskProject] = useState("")
  const [adding, setAdding] = useState<HTMLElement | null>(null)
  const [newTaskShared, setNewTaskShared] = useState<SharedPlan | null>(null)
  const [sharedAsk, setSharedAsk] = useState<OpenSharedAsk | null>(null)
  const closeNewTask = useCallback(() => {
    setNewTask(false)
    setNewTaskShared(null)
    setNewTaskProject("")
    newTaskAnchor.current?.focus()
  }, [])
  const closeNavForNewTask = () => {
    if (!compact || nav !== "open") return
    setNewTaskAfterNav(true)
    setNav("closed")
  }
  const openShared = (button: HTMLElement | null, ask: OpenSharedAsk = {}) => {
    newTaskAnchor.current = button
    closeNavForNewTask()
    setNewTask(false)
    setNewTaskShared(null)
    setSharedAsk(ask)
  }
  /** A plan somebody shared, chosen in Open shared: New task has it filled in, beside an unfinished request. */
  const openNewTaskFromShared = (plan: SharedPlan, target: ProjectTarget | null) => {
    // Open shared goes first: its project list gives the focus back as it leaves, and New task takes it after.
    flushSync(() => setSharedAsk(null))
    setNewTaskFactory(null)
    setNewTaskKind(undefined)
    setNewTaskAgent(null)
    setNewTaskLaunchDraft(null)
    setNewTaskShared(plan)
    if (target) setNewTaskTarget(target)
    setNewTaskProject(target?.project.id ?? "")
    setNewTask(true)
  }
  const openNewTask = (button: HTMLElement, pick: NewPick = "task") => {
    if (pick === "shared") return openShared(button)
    setNewTaskFactory(null)
    setNewTaskKind(pick)
    setNewTaskAgent(null)
    newTaskAnchor.current = button
    closeNavForNewTask()
    setNewTaskProject("")
    setNewTask(true)
  }
  /** An unfinished request stays: only its factory changes. */
  const openNewTaskWith = (factory: FactoryStart, button: HTMLElement) => {
    openNewTask(button, factory.kind)
    setNewTaskFactory(factory)
    setNewTaskProject(factory.projectId ?? "")
  }
  const openNewTaskIn = (projectId: string, header: HTMLElement | null) => {
    setNewTaskFactory(null)
    setNewTaskKind(undefined)
    setNewTaskAgent(null)
    newTaskAnchor.current = header
    closeNavForNewTask()
    setAdding(null)
    setNewTaskProject(projectId)
    setNewTask(true)
  }
  const openNewTaskOn = (projectId: string, request: string, button: HTMLElement) => {
    setNewTaskFactory(null)
    setNewTaskKind(undefined)
    setNewTaskAgent(null)
    newTaskAnchor.current = button
    closeNavForNewTask()
    setAdding(null)
    setNewTaskDraft(request)
    setNewTaskLaunchDraft(null)
    setNewTaskProject(projectId)
    setNewTask(true)
  }
  useFollowUp(openNewTaskOn)
  const openAddProject = (button: HTMLElement) => {
    if (compact) setNav("closed")
    setAdding((was) => (was === null ? button : null))
  }
  return {
    newTask,
    newTaskAfterNav,
    setNewTaskAfterNav,
    newTaskDraft,
    setNewTaskDraft,
    newTaskLaunchDraft,
    setNewTaskLaunchDraft,
    newTaskAgent,
    setNewTaskAgent,
    newTaskKind,
    newTaskFactory,
    newTaskTarget,
    setNewTaskTarget,
    newTaskProject,
    newTaskShared,
    sharedAsk,
    closeShared: () => setSharedAsk(null),
    openShared,
    openNewTaskFromShared,
    newTaskAnchor,
    adding,
    setAdding,
    closeNewTask,
    openNewTask,
    openNewTaskWith,
    openNewTaskIn,
    openNewTaskOn,
    openAddProject,
  }
}

type BindingState = { route: string; address: ArtifactFeedbackAddress; title: string }

function sameBinding(
  before: BindingState | null,
  routeScope: string,
  address: ArtifactFeedbackAddress,
  title: string,
): boolean {
  if (before === null || before.route !== routeScope || before.title !== title) return false
  return (
    before.address.scope === address.scope &&
    before.address.id === address.id &&
    before.address.file === address.file
  )
}

export function useArtifactBinding(routeScope: string, artifactDetail: boolean) {
  const [artifactBinding, setArtifactBinding] = useState<BindingState | null>(null)
  const bindArtifact = useCallback(
    (address: ArtifactFeedbackAddress, title: string) =>
      setArtifactBinding((before) =>
        sameBinding(before, routeScope, address, title)
          ? before
          : { route: routeScope, address, title },
      ),
    [routeScope],
  )
  const artifactAddress =
    artifactDetail && artifactBinding?.route === routeScope ? artifactBinding.address : null
  return { artifactBinding, bindArtifact, artifactAddress }
}

export function useTaskImplementFollow(
  task: TaskDetail | null,
  route: Route,
  go: (route: Route) => void,
) {
  const lastAction = useRef<{ id: string; action: string | null } | null>(null)
  useEffect(() => {
    if (task === null || route.view !== "task") return
    const was = lastAction.current
    lastAction.current = { id: task.id, action: task.action }
    if (
      was?.id === task.id &&
      was.action !== "implement" &&
      task.action === "implement" &&
      route.doc !== "implement"
    ) {
      go({ view: "task", id: task.id, doc: "implement" })
    }
  }, [task, route, go])
}

export function shouldLoadSubagents(
  routeView: Route["view"],
  newTask: boolean,
  firstRun: boolean,
): boolean {
  if (newTask || firstRun) return true
  return ["home", "settings", "task", "artifact", "artifacts", "product", "factories"].includes(
    routeView,
  )
}

export function isAppFirstRun(
  routeView: Route["view"],
  tasksData: TaskSummary[] | null,
  allTasksCount: number,
  _config?: Config | null,
): boolean {
  return routeView === "home" && tasksData !== null && allTasksCount === 0
}
