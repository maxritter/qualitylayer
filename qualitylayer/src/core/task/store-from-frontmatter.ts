// Reads a task from its Plan file's front matter.

import type { Frontmatter } from "../docs/frontmatter.ts"
import { FACTORY_LAYOUT, isFactoryFrontmatter, LAYOUT } from "../docs/names.ts"
import { GATE_MODES } from "../flow.ts"
import type { RepoRef } from "../paths.ts"
import { OVERRIDES } from "../scaling.ts"
import { taskTypeOf } from "./kinds.ts"
import type { Stage } from "./stages.ts"
import type { Task } from "./store.ts"

/** The stored overrides, keeping only the words the scaling rules know. */
function storedOverrides(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => (OVERRIDES as readonly unknown[]).includes(v))
}

/** The side the task's approvals happen on, when it has one of its own. */
const storedApprovals = ({ approvals }: Frontmatter): Pick<Task, "approvals"> =>
  approvals === "terminal" || approvals === "app" ? { approvals } : {}

function storedGateMode(frontmatter: Frontmatter): Pick<Task, "gateMode"> {
  const gateMode = GATE_MODES.find((mode) => mode === frontmatter.gate_mode)
  return gateMode !== undefined ? { gateMode } : {}
}

const storedBranch = ({ branch }: Frontmatter): Pick<Task, "branch"> =>
  typeof branch === "string" && branch !== "" ? { branch } : {}

/** The layout of a current task, with the run a factory's task is pinned to. */
function storedLayout(frontmatter: Frontmatter): Pick<Task, "layout" | "factory"> {
  if (!isFactoryFrontmatter(frontmatter)) return { layout: LAYOUT }
  const { factory_id: id, factory_run_id: runId, factory_digest: digest } = frontmatter
  if (typeof id !== "string" || typeof runId !== "string") return { layout: FACTORY_LAYOUT }
  return {
    layout: FACTORY_LAYOUT,
    factory: {
      id,
      runId,
      ...(typeof digest === "string" ? { definitionDigest: digest } : {}),
      ...(frontmatter.factory_background === true ? { background: true as const } : {}),
      ...(typeof frontmatter.factory_why === "string" ? { why: frontmatter.factory_why } : {}),
    },
  }
}

export function buildTaskFromFrontmatter(params: {
  frontmatter: Frontmatter
  stage: Stage
  earlier: boolean
  slug: string
  repo: Pick<RepoRef, "root" | "id">
  dir: string
  runtimeDir: string
}): Task {
  const { frontmatter, stage, earlier, slug, repo, dir, runtimeDir } = params
  return {
    slug,
    answers: frontmatter.answers === "terminal" ? "terminal" : "app",
    ...storedApprovals(frontmatter),
    ...storedGateMode(frontmatter),
    title: typeof frontmatter.title === "string" ? frontmatter.title : slug,
    type: taskTypeOf(frontmatter.type),
    ui: frontmatter.ui === true,
    overrides: storedOverrides(frontmatter.overrides),
    stage,
    iterations: typeof frontmatter.iterations === "number" ? frontmatter.iterations : 0,
    ...storedBranch(frontmatter),
    ...(frontmatter.origin === "existing-plan" ? { origin: "existing-plan" as const } : {}),
    ...(earlier ? { earlier: true as const } : storedLayout(frontmatter)),
    created: typeof frontmatter.created === "number" ? frontmatter.created : 0,
    repoRoot: repo.root,
    repoId: repo.id,
    dir,
    runtimeDir,
  }
}
