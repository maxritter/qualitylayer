// The demo task as the server reads it, before a moment's own state: who works, what is written, the four
// steps with their tasks. The areas beside this file add what a moment shows.

import { type DocRole, taskFiles } from "../../../core/docs/names.ts"
import { implementPrompt } from "../../../core/handoff/prompt.ts"
import type { Timeline, TimelineSlice, TimelineTask } from "../../../core/timeline.ts"
import type { ImplementOption, TaskDetail } from "../../api.ts"
import { DEMO_TASK_ID, ON_STANDARD } from "../identity.ts"
import { ME } from "../person.ts"
import { filesOfTask, testOf } from "./cards.ts"
import { demoSliceFiles } from "./diffs.ts"
import {
  BUILD_DECISIONS,
  type BuildPoint,
  doneOf,
  SLICES,
  STEP_MINUTES,
  type StoryStep,
  TASK_COUNT,
  tasksOf,
} from "./story-data.ts"

export const SLUG = "usage-based-billing"
export const PROJECT = "acme/platform"
const HOUR = 60 * 60_000

const FLOW_LINE =
  "Flow: built in this session, test first · security review (money paths) · deterministic checks and independent review."

function cardOf(
  step: StoryStep,
  card: { id: string; title: string },
  checked: boolean,
  inWork: boolean,
): TimelineTask {
  const test = testOf(step, card.id)
  return {
    id: card.id,
    title: card.title,
    checked,
    state: checked ? "done" : "open",
    objective: `${card.title}. Its test comes first.`,
    files: filesOfTask(step, card.id).map(({ path, status }) => ({
      path,
      mark: status === "A" ? "+" : "~",
      note: "",
    })),
    testFirst: { kind: "test", text: `\`${test}\` fails today and passes with the change.` },
    dod: [`${card.title}`],
    proof: `npm test -- ${test}`,
    design: [],
    owner: null,
    userAction: null,
    ...(inWork ? { started: Date.now() - STEP_MINUTES * 60_000 } : {}),
  }
}

/** How many tasks of a step are done: all of them once the build is over (Verify and later). */
const doneBy = (build: BuildPoint | null, step: StoryStep): number =>
  build === null ? step.tasks.length : doneOf(build, step)

/** The four steps as the timeline holds them. */
function stepsAt(build: BuildPoint | null): TimelineSlice[] {
  return SLICES.map((step) => {
    const done = doneBy(build, step)
    return {
      n: step.n,
      title: step.title,
      summary: step.words,
      validation: "automated: `npm run test:integration -- billing`",
      risky: null,
      commit: null,
      ...(step.dependsOn ? { dependsOn: step.dependsOn } : {}),
      ...(step.dependsReason ? { dependsReason: step.dependsReason } : {}),
      ...(done === step.tasks.length ? { filesChanged: demoSliceFiles(step.n).length } : {}),
      tasks: tasksOf(step).map((card, at) =>
        cardOf(step, card, at < done, build?.task === card.id),
      ),
    }
  })
}

/** One commit for each step. */
const COMMITS = [
  "4e1b7c2a90d35f68b1c4e7a2d9f03b56c8e1a470",
  "9c03fa61d2e84b7590a1c6d3f8e2b74105d9ac3e",
  "b85d20e7f31a6c94d0e5b8271fa3c69d42e07b1f",
  "7d2c1e0b4a9f3c58e1d62a07b9c4f8e3d5a1b2c6",
]

/** What the build settled in the steps it has begun. */
const settledBy = (build: BuildPoint | null) =>
  BUILD_DECISIONS.filter(({ step }) => build === null || step <= build.step)

const timelineAt = (build: BuildPoint | null): Timeline => ({
  slices: stepsAt(build),
  columns: [[1], [2, 3], [4]].map((wave) => wave.map((n) => ({ n, after: null }))),
  notes: settledBy(build).map(({ step, what, plan }, at) => ({
    task: plan ? null : (tasksOf(SLICES[step - 1] as StoryStep)[0]?.id ?? null),
    kind: plan ?? "tactical",
    text: what,
    full: null,
    line: at + 1,
  })),
  builder: null,
  judge: null,
  commits: SLICES.filter((step) => doneBy(build, step) === step.tasks.length).map((step) => ({
    sha: COMMITS[step.n - 1] ?? "",
    short: (COMMITS[step.n - 1] ?? "").slice(0, 7),
    subject: step.title,
    slice: step.n,
    tasks: tasksOf(step).map(({ id }) => id),
    files: demoSliceFiles(step.n).length,
    paths: demoSliceFiles(step.n).map(({ path }) => path),
  })),
  plan: { commit: "b7e2a90", diff: "" },
  tries: [],
  notVerified: [],
  docsImpact: [],
  prerequisites: [],
  contracts: [],
})

const NAMES = { "claude-code": "Claude Code", codex: "Codex", unknown: "Other agent" } as const

const prompts = (): ImplementOption[] =>
  (["claude-code", "codex", "unknown"] as const).map((id) => {
    const start = implementPrompt({ slug: SLUG }, id, FLOW_LINE, {
      slices: SLICES.length,
      tasks: TASK_COUNT,
    })
    return {
      agent: id === "unknown" ? "other" : id,
      name: NAMES[id],
      prompt: start.prompt,
      advice: start.advice,
    }
  })

/** What the build has when it starts: the approved Plan's size and a prompt for each agent. */
export const implementStart = (): NonNullable<TaskDetail["implementStart"]> => ({
  slices: SLICES.length,
  tasks: TASK_COUNT,
  agents: prompts(),
  flowLine: FLOW_LINE,
})

type BuiltSide = Pick<TaskDetail, "timeline" | "slices" | "progress">

const NOT_BUILT: BuiltSide = { timeline: null, slices: [], progress: null }

/** The built side of the task: as far as its build is, or whole. */
export const builtSide = (build: BuildPoint | null): BuiltSide => sideOf(timelineAt(build))

/** What a task holds of its build, from the build's own timeline. */
export function sideOf(timeline: Timeline): BuiltSide {
  const cards = timeline.slices.flatMap((step) => step.tasks)
  return {
    timeline,
    slices: timeline.slices.map((step) => ({
      n: step.n,
      title: step.title,
      validation: step.validation,
      tasks: step.tasks.map(({ id, title, checked }) => ({ id, title, checked })),
      approved: true,
    })),
    progress: {
      total: cards.length,
      checked: cards.filter((card) => card.checked).length,
      slices: timeline.slices.length,
    },
  }
}

export function billingBase(written: (role: DocRole) => boolean, now: number): TaskDetail {
  return {
    ...ON_STANDARD,
    id: DEMO_TASK_ID,
    answers: "app",
    title: "Usage-based billing",
    project: "platform",
    projectName: PROJECT,
    slug: SLUG,
    type: "feature",
    files: taskFiles(PROJECT, SLUG, "feature", written),
    overrides: [],
    stage: "plan",
    verifyMode: null,
    iterations: 0,
    created: now - 26 * HOUR,
    dir: `/home/dev/.qualitylayer/projects/platform/tasks/${SLUG}`,
    archived: false,
    branch: "feat/usage-billing",
    gate: null,
    session: null,
    ...NOT_BUILT,
    helpers: [],
    action: null,
    waitingSince: null,
    closing: null,
    quality: [],
    flow: {
      researchHelpers: true,
      security: true,
      planReview: "second-opinion",
      changeSecondOpinion: true,
      splitProposal: false,
    },
    implementStart: null,
    buildLog: null,
    docs: [],
    comments: [],
    events: [],
    prDescription: null,
    verification: [],
    showMe: [],
    evidence: [],
    review: null,
    me: ME,
  }
}
