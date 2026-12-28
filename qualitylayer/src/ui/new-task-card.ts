// The New task card's shared half: the same request, choices and actions wherever the card stands, in
// its dialog or open on Home. What only one of them decides (a kind, a factory) is added there.
import type { useTerminalLayout } from "./agent-window/layout.tsx"
import type { Api, Config, Project, SubagentModels } from "./api.ts"
import type { useNewTaskControls } from "./app-workspace.ts"
import type { Route } from "./hooks.ts"
import type { NewTaskProps } from "./new-task-model.ts"
import type { ProjectFolderApi } from "./ProjectPicker.tsx"
import type { useOptionalRuns } from "./run-context.tsx"
import type { RunSupport } from "./runs-api.ts"

export type NewTaskCard = Omit<
  NewTaskProps,
  | "project"
  | "initialAgent"
  | "initialKind"
  | "initialFactory"
  | "initialShared"
  | "onBackToShared"
  | "inApp"
> & {
  /** The agents or the projects are still being read; one that failed is not. */
  reading?: boolean
}

export function projectFolderApiFor(api: Api): ProjectFolderApi | undefined {
  return api.projectFolder && api.chooseProjectFolder
    ? {
        projectFolder: api.projectFolder,
        projectFolders: api.projectFolders,
        chooseProjectFolder: api.chooseProjectFolder,
        pickProjectFolder: api.pickProjectFolder,
      }
    : undefined
}

/** What the App can start; undefined only while that is still read, never after it failed. */
function runSupportOf(runs: ReturnType<typeof useOptionalRuns>): RunSupport | undefined {
  if (runs?.support) return runs.support
  return runs === null || runs.loaded || runs.error !== undefined ? { supported: false } : undefined
}

export function newTaskCard({
  api,
  config,
  nt,
  runs,
  subagents,
  reading,
  projects,
  onCopy,
  go,
  terminalLayout,
  reload,
}: {
  api: Api
  config: Config | null
  nt: ReturnType<typeof useNewTaskControls>
  runs: ReturnType<typeof useOptionalRuns>
  subagents: SubagentModels[] | null
  reading: boolean
  projects: Project[]
  onCopy: (text: string, note: string) => Promise<boolean>
  go: (route: Route) => void
  terminalLayout: ReturnType<typeof useTerminalLayout>
  reload: { config: () => void; tasks: () => void; projects: () => void }
}): NewTaskCard | null {
  if (config === null) return null
  return {
    config,
    draft: nt.newTaskLaunchDraft,
    onDraft: nt.setNewTaskLaunchDraft,
    historyApi: api.agentHistory,
    agentHealth: api.agentHealth,
    selectedTarget: nt.newTaskTarget,
    onTarget: nt.setNewTaskTarget,
    folderApi: projectFolderApiFor(api),
    runSupport: runSupportOf(runs),
    installed: subagents,
    reading,
    projects,
    prompt: nt.newTaskDraft,
    onPrompt: nt.setNewTaskDraft,
    onOpenShared: (start) => nt.openShared(nt.newTaskAnchor.current, { start }),
    onCopy,
    onRememberPlanning: async (choice) => {
      await api.putConfig({ planning: { lastStart: choice } })
      reload.config()
    },
    onStarted: (run) => {
      reload.config()
      reload.tasks()
      reload.projects()
      if (!run.task) return
      runs?.select(run.id)
      go({ view: "task", id: run.task, doc: null })
      terminalLayout?.setPanel("terminal")
    },
    onClose: nt.closeNewTask,
  }
}
