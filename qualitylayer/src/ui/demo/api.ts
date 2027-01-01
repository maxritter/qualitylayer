// The website demonstration uses the real UI and this in-memory API.
// It never fetches a local Cockpit or starts an agent. Demo settings stay in this browser.

import { isNativeAgent } from "../../core/agents/ids.ts"
import type { Comment, interactionApi, TaskDetail } from "../api.ts"
import type { RunStart } from "../run-context.tsx"
import { createMemoryLookApi } from "../sidebar/look-api.ts"
import { setBranchApi } from "../start-branch.ts"
import type { ScreenEvidenceApi } from "../steps/verify/screens-api.ts"
import type { WalkthroughApi } from "../timeline/walkthrough-api.ts"
import { createDemoRunAdapter, type RunDemoMoment, runMomentFrom } from "./agent-window.ts"
import { buildArtifactRoutes } from "./api-artifacts-routes.ts"
import { buildProjectFolderRoutes, DEMO_LOOKS, initFolderProjects } from "./api-config.ts"
import { savePutComments } from "./api-docs-comments.ts"
import { handleDocsRoute } from "./api-docs-threads.ts"
import { handleDemoGate } from "./api-gate.ts"
import { buildLifecycleRoutes } from "./api-lifecycle-routes.ts"
import { handleAnswerQuestion, handleChangeAnswer } from "./api-questions-gate.ts"
import { wrapDemoRuns } from "./api-runs-wrap.ts"
import { buildSettingsRoutes } from "./api-settings-routes.ts"
import { Stories } from "./api-story.ts"
import { buildTaskReadRoutes } from "./api-task-routes.ts"
import { allocateDemoTask, buildDemoTasks, chatLive, initDemoTasks } from "./api-tasks-init.ts"
import { createDemoArtifactFeedback } from "./artifact-feedback.ts"
import { demoArtifactSource } from "./artifact-source.ts"
import { createDemoArtifacts, type DemoArtifacts } from "./artifacts.ts"
import { createDemoAutomations } from "./automations.ts"
import { createDemoBoard } from "./board.ts"
import { addDemoBoardPlans, boardPlan } from "./board-plans.ts"
import type { DemoPages } from "./fetch-artifacts.ts"
import { PROJECTS, QUIET_TASKS } from "./fixtures.ts"
import { FLAGSHIP_MOMENT, type FlagshipStage } from "./flagship.ts"
import { BANK_TASK, CROWD_TASKS, type DemoVariant } from "./items.ts"
import { createDemoMemory } from "./memory.ts"
import { demoPlanner } from "./page-edit.ts"
import { showTasksInRuns } from "./run-tasks.ts"
import { createDemoSessions } from "./sessions.ts"
import { isOlderWork } from "./shipped-work.ts"
import { focusMember } from "./task/batch.ts"
import { demoBranch } from "./task/branch.ts"
import { DEMO_TASK_ID, type Moment } from "./task/index.ts"
import { demoCancelMore } from "./task/question-more.ts"

export { DEMO_LOOKS }

type DemoApiArgs = [
  onChange?: () => void,
  stage?: FlagshipStage,
  variant?: DemoVariant,
  askedMoment?: Moment,
  initialRun?: RunDemoMoment,
  sharedRuns?: ReturnType<typeof createDemoRunAdapter>,
  tourScene?: "chat",
]

function resolveRunMoment(
  search: string,
  chatFixture: string | null,
  initialRun?: RunDemoMoment,
): RunDemoMoment | undefined {
  const fromUrl = runMomentFrom(search)
  if (fromUrl !== undefined) return fromUrl
  if (chatFixture === "empty") return undefined
  if (chatFixture === "starting") return "starting"
  if (chatFixture === "failed") return "stopped"
  return chatFixture ? "running" : initialRun
}

function findDemoTask(tasks: readonly TaskDetail[], id: string, chatRunning: boolean): TaskDetail {
  const found = tasks.find((t) => t.id === id)
  if (!found)
    throw new Error(
      "This illustrative task is no longer in the demo. Choose another task or reset the demo.",
    )
  // Only an agent at work gives a sign of life: one that waits or has finished keeps its last one.
  if (found.session?.state === "busy" && !QUIET_TASKS.has(found.id) && found.stage !== "shipped")
    found.session.heartbeat = Date.now()
  if (chatRunning && found.id === DEMO_TASK_ID) found.live = chatLive(Date.now())
  return found
}

function taskMarkFor(tasks: readonly TaskDetail[], id: string) {
  const found = tasks.find((t) => t.id === id)
  if (found === undefined) return undefined
  return {
    id,
    title: found.title,
    step: found.stage,
    state:
      found.action !== null
        ? ("you" as const)
        : QUIET_TASKS.has(id)
          ? ("quiet" as const)
          : ("work" as const),
  }
}

function storyAgentChange(
  storyDemo: boolean,
  artifactsDemo: DemoArtifacts,
  onChange: () => void,
  file: string,
) {
  if (!storyDemo || !file.endsWith("order-payments.html")) return undefined
  return {
    answer:
      "Done. The line under Ask the bank again now says when support last asked and what the bank said.",
    apply: () => {
      artifactsDemo.showLastAsked()
      onChange()
    },
  }
}

async function factoryRunOf(task: TaskDetail) {
  const { factoryRun } = (await import("./bug-run.ts")).withBugRun(task)
  if (!factoryRun) throw new Error("This illustrative task has no factory run.")
  return factoryRun
}

function cancelMore(task: TaskDetail, onChange: () => void) {
  demoCancelMore(task)
  onChange()
  return { question: task.question }
}

function fileAway(tasks: readonly TaskDetail[], id: string, archived: boolean): void {
  const task = tasks.find((t) => t.id === id)
  if (!task) return
  task.archived = archived
  task.archivedAt = archived ? Date.now() : undefined
}

/** `?before`: the payments task does not exist yet, so the Board has no card of it (story-world.ts). */
const boardTasks = (tasks: TaskDetail[], params: URLSearchParams) =>
  params.has("before") ? tasks.filter((task) => task.id !== DEMO_TASK_ID) : tasks

/**
 * The demo's world. No double charges is the demo task of `task/` in every mode: `stage` (the
 * website's `?flagship=<stage>`) picks the moment it opens at, and `?moment=<id>` (`askedMoment`) picks
 * any moment and adds the product task.
 */
export function createDemoApi(...args: DemoApiArgs) {
  const [
    onChange = () => {},
    stage = "plan",
    variant = {},
    askedMoment,
    initialRun,
    sharedRuns,
    tourScene,
  ] = args
  const moment: Moment = askedMoment ?? FLAGSHIP_MOMENT[stage]
  const search = typeof location === "undefined" ? "" : location.search
  const params = new URLSearchParams(search)
  const chatFixture = params.get("chat") ?? (tourScene === "chat" ? "running" : null)
  const chatRunning = chatFixture === "running"
  const storyDemo = params.has("story")

  // Board cards and direct links can open tasks that the calm Home leaves out.
  const taskVariant = { ...variant, home: undefined }
  let tasks = initDemoTasks(moment, askedMoment, taskVariant, params, chatFixture)
  const folderFixture = new URLSearchParams(
    typeof window === "undefined" ? "" : window.location.search,
  ).get("project-folders")
  const folderProjects = initFolderProjects(folderFixture, variant)
  addDemoBoardPlans(tasks, folderProjects)
  const stories = new Stories({
    moment,
    variant,
    params,
    chat: chatFixture !== null,
    still: sharedRuns !== undefined || params.has("tour"),
    onChange: () => {
      runs.retell()
      onChange()
    },
    find: (id) => tasks.find((task) => task.id === id),
  })
  const { path } = stories
  const startTask = (request: RunStart): string => {
    const id = allocateDemoTask(tasks, folderProjects, request)
    stories.begin(id, request)
    return id
  }
  showTasksInRuns(() => tasks)

  const demoSessions = createDemoSessions()
  const runs =
    sharedRuns ??
    createDemoRunAdapter(
      resolveRunMoment(search, chatFixture, initialRun),
      onChange,
      DEMO_TASK_ID,
      startTask,
    )
  setBranchApi(demoBranch(moment, DEMO_TASK_ID, storyDemo))

  const board = createDemoBoard({
    projects: () => folderProjects,
    changeTask(id, op) {
      if (op === "delete-task") tasks = tasks.filter((t) => t.id !== id)
      else fileAway(tasks, id, op === "archive-task")
      onChange()
    },
    tasks: () => boardTasks(tasks, params),
    location: (project) => folderProjects.find((item) => item.id === project)?.paths[0],
    start(project, card) {
      const location = folderProjects.find((item) => item.id === project)?.paths[0]
      if (!location) throw new Error("Choose a registered project.")
      const id = startTask({
        purpose: { kind: "new-task", type: "feature", request: card.title, title: card.title },
        agent: isNativeAgent(card.agent) ? card.agent : "codex",
        cwd: location,
        idempotencyKey: `board-${project}-${card.id}`,
      })
      onChange()
      return id
    },
  })

  const get = (id: string): TaskDetail => findDemoTask(tasks, id, chatRunning)
  const artifactsDemo = createDemoArtifacts({
    markOf: (id) => taskMarkFor(tasks, id),
    projects: () => folderProjects,
    story: storyDemo,
  })
  const lastingNotes: Comment[] = []

  const look = createMemoryLookApi({
    seed: DEMO_LOOKS,
    renameTask: (id, title) => {
      get(id).title = title
    },
    reveal: () => {},
    onChange,
  })

  const gate: WalkthroughApi["gate"] = async (...gateArgs) => {
    const [id, requested, remark, gateId, ship, options] = gateArgs
    return handleDemoGate({
      task: get(id),
      requested,
      remark,
      gateId,
      ship,
      options,
      onChange,
      path,
    })
  }

  const taskReadRoutes = buildTaskReadRoutes({
    tasks: () =>
      tasks.filter(
        ({ id }) =>
          id !== BANK_TASK &&
          !boardPlan(id) &&
          !isOlderWork(id) &&
          (variant.home !== "calm" || !CROWD_TASKS.has(id)),
      ),
    get,
    moment,
    chatFixture,
    chatRunning,
    params,
    onChange,
  })

  const artifactFeedback = createDemoArtifactFeedback({
    localSource: (address) => demoArtifactSource(api, address),
    agentChanges: (address) => storyAgentChange(storyDemo, artifactsDemo, onChange, address.file),
  })
  const api: WalkthroughApi &
    ScreenEvidenceApi &
    Pick<DemoPages, "planEdited"> & { docsRoute: typeof interactionApi.taskRoute } = {
    planEdited: demoPlanner(get, onChange),
    wakeTask: async () => ({ wake: { status: "delivered", mode: "injected" } }),
    docsRoute: <T>(id: string, lane: string, action: string, init?: RequestInit) =>
      handleDocsRoute<T>(get(id), lane, action, init, onChange),
    memory: createDemoMemory(onChange),
    automations: createDemoAutomations(PROJECTS.map(({ id, name }) => ({ id, name }))),
    agentHistory: {
      sessions: async () => ({ total: 0, sessions: [] }),
      resume: async () => {
        throw new Error("This illustrative folder has no agent sessions to resume.")
      },
    },
    ...buildProjectFolderRoutes(folderProjects, folderFixture),
    ...taskReadRoutes,
    ...buildArtifactRoutes({
      get,
      artifactsDemo,
      lastingNotes,
      look,
      chatFixture,
      onChange,
      apiRef: () => api,
    }),
    artifactCommentReview: async (where, file, signal) =>
      (await artifactFeedback.read({ ...where, file }, signal)).threads,
    artifactCommentState: (where, file, id, open) =>
      artifactFeedback.state({ ...where, file }, id, open),
    recordArtifactComment: (where, file, input, files) =>
      artifactFeedback.post({ ...where, file }, input, files),
    putComments: async (id, doc, drafts) => savePutComments(get(id), doc, drafts, onChange),
    gate,
    // Confirming the reproduction starts the next stage, as the factory's own edge does.
    factoryGate: async (id, input) => {
      const task = get(id)
      stories.decided(task, input.decision)
      return { ok: true, applied: true, duplicate: false, run: await factoryRunOf(task) }
    },
    answerQuestion: async (id, body) => handleAnswerQuestion(get(id), body, onChange, path),
    focusQuestion: async (id, question) => {
      focusMember(get(id), question)
      onChange()
    },
    cancelMore: async (id) => cancelMore(get(id), onChange),
    changeAnswer: async (id, body) => handleChangeAnswer(get(id), body, onChange),
    ...buildLifecycleRoutes({
      get,
      tasks: () => tasks,
      setTasks: (next) => {
        tasks = next
      },
      onChange,
      gate,
      path,
    }),
    ...buildSettingsRoutes({ storyDemo, onChange, runs, demoSessions }),
  }

  return {
    api,
    board,
    look,
    runs: wrapDemoRuns(runs, {
      chatFixture,
      params,
      promoteChat: async (id, type) => {
        const promoted = await taskReadRoutes.promoteChat(id, type)
        path.begun(get(id), "payments", get(id).session?.agent)
        return promoted
      },
      onStart: (request) => stories.launched(request),
      onChange,
      onMessage: (id, text) => stories.heard(id, text),
    }),
    artifactFeedback,
    reset: () => {
      board.reset()
      look.reset()
      const added = folderProjects.findIndex((item) => item.id === "empty-demo")
      if (added !== -1) folderProjects.splice(added, 1)
      artifactsDemo.reset()
      runs.reset()
      demoSessions.reset()
      stories.open()
      tasks = buildDemoTasks(moment, askedMoment, taskVariant)
      addDemoBoardPlans(tasks, folderProjects)
      onChange()
    },
  }
}
