// States around a stage that no moment of the demo reaches. Each changes only what the demo's server answers,
// so the production components draw the state. A page names one for its state: `data-with-<state>="<name>"`.

import type { Comment } from "../../../src/core/gate/comments.ts"
import { laneResult } from "../../../src/core/pages/lanes.ts"
import { factsWords, redWhy } from "../../../src/core/stop/facts-words.ts"
import type { StopFacts, StopView } from "../../../src/core/stop/types.ts"
import type { FactoryStageDef } from "../../../src/factory-contracts.ts"
import type { Api, TaskDetail, TaskSummary } from "../../../src/ui/api.ts"
import { createDemoApi } from "../../../src/ui/demo/api.ts"
import { readTaskWalkthrough } from "../../../src/ui/demo/api-task-docs.ts"
import { DEMO_TASK_ID } from "../../../src/ui/demo/identity.ts"
import { asReviewTask, DEMO_REVIEW } from "../../../src/ui/demo/review-only.ts"
import { demoStopHtml } from "../../../src/ui/demo/stop-pages.ts"
import type { WalkthroughApi } from "../../../src/ui/timeline/walkthrough-api.ts"

type DemoApi = Api & Partial<Pick<WalkthroughApi, "walkthrough">>
type Change = (api: DemoApi) => Partial<DemoApi>

const isStopPage = (file: string) => /(?:^|\/)page-[^/]+\.html$/.test(file)

const taskChanged =
  (change: (task: TaskDetail) => TaskDetail): Change =>
  (api) => ({ task: async (id, signal) => change(await api.task(id, signal)) })

const stopChanged = (id: string, change: (stop: StopView) => StopView) =>
  taskChanged((task) => {
    const stop = task.stops?.[id]
    return stop ? { ...task, stops: { ...task.stops, [id]: change(stop) } } : task
  })

const STILL_RED: StopFacts["red"] = [
  {
    name: "npm run build",
    why: redWhy({ state: "on_base", reason: "the old Windows runner has no Node 24" }),
  },
  {
    name: "npm run test:legacy",
    why: redWhy({ state: "kept", since: "change", reason: "it needs the retired mail server" }),
  },
]

/** The person's comment on the review's page, which the agent has already. */
const REVIEW_COMMENT: Comment = {
  id: "c-review",
  doc: "artifacts/page-review.html",
  quote: "",
  remark: "Name the two accounts this happens to, so I can warn them.",
  created: Date.now() - 2 * 60_000,
  spot: { x: 40, y: 700, section: "1. An account without usage gets an error" },
}

/** The demo's task as the review of somebody's pull request, with its page and its code. */
const review =
  (comments: Comment[]): Change =>
  (api) => {
    const asReview = <T extends TaskSummary>(task: T): T => {
      if (task.id !== DEMO_TASK_ID) return task
      const copy = structuredClone(task)
      asReviewTask(copy as unknown as TaskDetail, DEMO_REVIEW)
      return { ...copy, comments }
    }
    const read = async (id: string) => asReview(await api.task(id))
    return {
      tasks: async (...asked) => (await api.tasks(...asked)).map(asReview),
      task: async (id, signal) => asReview(await api.task(id, signal)),
      walkthrough: async (id) => readTaskWalkthrough(await read(id), null),
      artifactPage: async (where, file) =>
        (where.scope === "task" ? await demoStopHtml(await read(where.id), file) : undefined) ??
        api.artifactPage(where, file),
    }
  }

/** Own stages with the long names a team gives them, between the built-in ones. */
const LONG_STAGES = [
  "Security and privacy review",
  "Performance comparison",
  "Staging rollout check",
  "Message to customers",
]

const manyStages = taskChanged((task) => {
  const run = task.factoryRun
  const pattern = run?.pinnedSpec.blueprint.stages["fix"]
  if (!run || !pattern) return task
  const { blueprint } = run.pinnedSpec
  const own = LONG_STAGES.map(
    (displayName, at): FactoryStageDef => ({
      ...pattern,
      id: `own-${at + 1}`,
      displayName,
      description: `${displayName}, before the result goes to you.`,
      surface: "stage",
    }),
  )
  const last = blueprint.stageOrder.at(-1) as string
  return {
    ...task,
    stageCount: blueprint.stageOrder.length + own.length,
    factoryRun: {
      ...run,
      pinnedSpec: {
        ...run.pinnedSpec,
        blueprint: {
          ...blueprint,
          stages: { ...blueprint.stages, ...Object.fromEntries(own.map((s) => [s.id, s])) },
          stageOrder: [...blueprint.stageOrder.slice(0, -1), ...own.map((s) => s.id), last],
        },
      },
    },
  }
})

export const STOP_STATES = {
  /** The page cannot be read, the document stands in its place; Try again reads the page. */
  "not-opened": (api) => {
    let reads = 0
    return {
      artifactPage: async (where, file) => {
        if (isStopPage(file) && reads++ === 0) throw new Error("The page could not be read.")
        return api.artifactPage(where, file)
      },
    }
  },
  /** The page was drawn again while the person read: the server refuses the decision in these words. */
  moved: () => ({
    factoryGate: async () => {
      throw new Error(
        "The page changed while you were reading. Look at the new version, then decide.",
      )
    },
  }),
  /** The stop is open and its page is on the way: the document can be read and decided meanwhile. */
  drawing: (api) => {
    const working = createDemoApi(undefined, "plan", {}, "plan-work").api
    const drawn = async <T extends TaskSummary>(task: T): Promise<T> => {
      if (task.id !== DEMO_TASK_ID) return task
      const { live, session } = await working.task(DEMO_TASK_ID)
      return { ...task, live, session, pageDue: { since: Date.now() - 2 * 60_000 } }
    }
    return {
      tasks: async (...asked) => Promise.all((await api.tasks(...asked)).map(drawn)),
      task: async (id, signal) => {
        const task = await drawn(await api.task(id, signal))
        const plan = task.stops?.["plan"]
        if (id !== DEMO_TASK_ID || !plan) return task
        return { ...task, stops: { ...task.stops, plan: { ...plan, page: null } } }
      },
    }
  },
  /** The approved copy is gone: Compare shows the one sent back and says so. */
  "approved-unread": (api) => ({
    artifactRevision: async (where, file, copy) => {
      if (copy === "approved") throw new Error("This version could not be read.")
      return api.artifactRevision?.(where, file, copy) ?? ""
    },
  }),
  /** One check was red before the change, one new with it: nobody could fix either here. */
  red: taskChanged((task) => {
    const stop = task.stops?.["verify"]
    if (!stop?.facts) return task
    const facts = { ...stop.facts, checks: { passed: 2, failed: 0 }, red: STILL_RED }
    const commands = [
      ...["npm run typecheck", "npm run lint"].map((command) => ({
        command,
        exit: 0,
        outcome: "passed" as const,
      })),
      ...STILL_RED.map(({ name }) => ({ command: name, exit: 1, outcome: "failed" as const })),
    ]
    return {
      ...task,
      stops: {
        ...task.stops,
        verify: { ...stop, facts: { ...facts, words: factsWords(facts) } },
      },
      verifyActivity: { projectChecks: { at: Date.now() - 25 * 60_000, commands } },
      verifyLanes: (task.verifyLanes ?? []).map((lane) =>
        lane.id === "checks"
          ? {
              ...lane,
              result: laneResult("done", ["1 red before this change", "1 still red", "4 checks"]),
            }
          : lane,
      ),
    }
  }),
  /** The checks ran on another commit than the one checked out and the one the result names. */
  "other-commit": taskChanged((task) => {
    const receipt = task.verifyActivity?.projectChecks
    if (!receipt) return task
    const branch = "feat/usage-billing"
    return {
      ...task,
      verifyActivity: {
        ...task.verifyActivity,
        projectChecks: {
          ...receipt,
          checked: { head: "a41c9e2", branch },
          checkout: { head: "7d20b6f", branch },
          candidate: { head: "7d20b6f", branch },
        },
      },
    }
  }),
  /** Screens were recorded, and no row of the proof names one. */
  "uncited-screens": taskChanged((task) => {
    const stop = task.stops?.["verify"]
    if (!stop) return task
    return {
      ...task,
      evidence: [...task.evidence, "evidence/screen-4f1c2a.png"],
      stops: {
        ...task.stops,
        verify: {
          ...stop,
          proof: stop.proof.map((row) => ({
            ...row,
            evidence: row.evidence.filter(({ kind }) => kind !== "picture"),
          })),
        },
      },
    }
  }),
  review: review([]),
  "review-comment": review([REVIEW_COMMENT]),
  /** A finding the agents still work on. */
  "open-finding": (api) => ({
    walkthrough: async (id) => {
      if (!api.walkthrough) throw new Error("The change could not be read.")
      const walk = await api.walkthrough(id)
      return {
        ...walk,
        findings: [
          {
            id: "open-1",
            by: "Independent review",
            file: "services/gateway/src/middleware.ts",
            line: 21,
            what: "A request that fails after the response is not counted.",
            state: "open" as const,
          },
        ],
      }
    },
  }),
  "many-stages": manyStages,
} satisfies Record<string, Change>

/** The demo's answers with one of the states above; unchanged without a name. */
export function withStopState(api: DemoApi, name: string | undefined): DemoApi {
  if (name === undefined) return api
  const change = Object.entries(STOP_STATES).find(([id]) => id === name)?.[1]
  if (change === undefined) throw new Error(`No state is called "${name}"`)
  return { ...api, ...(change as Change)(api) }
}
