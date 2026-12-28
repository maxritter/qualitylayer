// A task carried through the built binary to the start of its build: the Plan (written, drafted and
// approved) comes from the scripted walk (tests/helpers/taskWalk.ts and scriptedAgent.ts); then the
// build session writes the cards and starts the build (`build start`), as the person's build session
// does, so the task stands at its first Implement reply with the build record in place. A suite that
// needs its own cards passes them: they are the build session's to write, so no amendment is needed.

import { join } from "node:path"
import { agentFileOf } from "../../src/core/docs/names.ts"
import { writeCardsFile } from "../helpers/cardFiles.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { TASK_CARDS, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import type { TmpRepo } from "../helpers/tmpRepo.ts"

export type BuildStart = {
  slug: string
  /** The folder of the task under docs/plans. */
  dir: string
  /** The first Implement reply: the build's first brief. */
  reply: Record<string, unknown>
}

export type BuildOptions = {
  /** The cards the build session writes (as `cardsOfSlices` writes them) instead of the fixture's. */
  cards?: string
  /** Rewrites the Plan the scripted agent writes, before it is drafted and approved. */
  plan?: (text: string) => string
  /** Rewrites the Plan's agents' file (its project checks, its contracts) before the approval. */
  planAgents?: (text: string) => string
}

/**
 * A task whose Plan is approved and whose planning session stopped: the build has not started.
 * With `cards`, the build session's cards are written beside the Plan already.
 */
export async function reachBuild(
  repo: TmpRepo,
  title: string,
  options: BuildOptions = {},
): Promise<{ slug: string; dir: string; session: Record<string, string> }> {
  const { cards, plan, planAgents } = options
  const session = { QUALITYLAYER_SESSION: `walk-${title}` }
  const trace = await runAgent(repo, title, {
    env: session,
    answers: "app",
    ...(plan !== undefined ? { plan: plan(TASK_PLAN) } : {}),
    ...(planAgents !== undefined ? { planAgents: planAgents(TASK_PLAN_AGENTS) } : {}),
  })
  if (trace.taskSlug === "" || trace.final.json.stop !== "implement")
    throw new Error(
      `the scripted walk did not stop after the Plan: ${JSON.stringify(trace.final.json).slice(0, 800)}`,
    )
  const slug = trace.taskSlug
  const dir = join(repo.repo, "docs", "plans", slug)
  if (cards !== undefined) await writeCardsFile(join(dir, agentFileOf("implement")), cards)
  return { slug, dir, session }
}

/** Walk a new task to the build's first Implement reply, its cards written. */
export async function startBuild(
  repo: TmpRepo,
  title: string,
  options: BuildOptions = {},
): Promise<BuildStart> {
  const { slug, dir, session } = await reachBuild(repo, title, {
    ...options,
    cards: options.cards ?? TASK_CARDS,
  })
  const started = await repo.run(["build", "start", "--task", slug], { env: session })
  if (started.json.ok !== true || started.json.phase !== "implement")
    throw new Error(`the build did not start: ${JSON.stringify(started.json).slice(0, 800)}`)
  return { slug, dir, reply: started.json }
}
