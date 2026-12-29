// A scripted agent that carries a new task through the built binary as far as a scenario needs: to
// the Plan's open gate (the Plan written and drafted, the agent walked away), to the start of the
// build (Plan approved, the cards written by the build session, nothing built yet) or to the final
// approval (built and verified, the Verify page turned to the person). It does what each reply
// asks, as a real agent would, through the scripted agent; the longer walk to shipped is
// tests/e2e/three-to-shipped.test.ts.

import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { leaveAtPlan, runAgent } from "./scriptedAgent.ts"
import { replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "./taskDocs.ts"
import type { TmpRepo } from "./tmpRepo.ts"

/**
 * `plan-gate`: the Plan's gate is open and the agent walks away from it; `implement`: the build
 * session wrote the cards and the build starts next; `final`: the build passed Verify and the
 * final approval is next.
 */
export type TaskStop = "plan-gate" | "implement" | "final"

/**
 * Walks a new task, started with `title`, to `until`; returns its slug and the last reply. With
 * `resume` (the slug of a task left at its Plan gate by an earlier `plan-gate` walk) it approves
 * the Plan and goes on.
 */
export async function walkTaskTo(
  repo: TmpRepo,
  title: string,
  until: TaskStop,
  resume?: string,
  /** More arguments for the task's start, such as `--terminal`. */
  startArgs: string[] = [],
  /** The Plan the agent drafts, such as one with a Your call. */
  plan: string = TASK_PLAN,
): Promise<{ slug: string; reply: Record<string, unknown> }> {
  // Another task may be open in the same repository: this agent is its own session, so a bare
  // `next` follows the task it started.
  const env = { QUALITYLAYER_SESSION: `walk-${title}` }
  // A person who chose where they answer and approve (Settings or the first start) is not asked
  // again: that task follows the saved place, split sides included.
  const placeChosen =
    resume === undefined &&
    (await Bun.file(join(repo.home, ".qualitylayer", "config.json"))
      .json()
      .then((config) => (config as { answerPlaceChosen?: unknown }).answerPlaceChosen === true)
      .catch(() => false))
  const names = startArgs.some((arg) => arg === "--app" || arg === "--terminal")
  const trace = await runAgent(repo, resume !== undefined ? "" : title, {
    env,
    plan,
    startArgs,
    ...(placeChosen || names ? { answers: "saved" as const } : { answers: "app" as const }),
    ...(until === "plan-gate"
      ? { gate: leaveAtPlan }
      : { build: true, stopAt: until === "implement" ? "implement" : "final" }),
  })
  const stuck = (what: string): never => {
    throw new Error(
      `the scripted walk stopped at ${what}: ${JSON.stringify(trace.final.json).slice(0, 800)}`,
    )
  }
  if (trace.taskSlug === "") return stuck("a refused command")
  if (until === "plan-gate") {
    // The last reply is the gate's own: the one the agent walked away from.
    const opened = [...trace.steps].reverse().find((step) => step.command[0] === "gate")
    if (opened === undefined || opened.result.json.ok !== true) return stuck("the Plan's gate")
    return { slug: trace.taskSlug, reply: opened.result.json }
  }
  if (trace.final.json.ok !== true) return stuck("a refused command")
  return { slug: trace.taskSlug, reply: trace.final.json }
}

/** The artifact the browser fixtures draw into a task: one page with two states, as `artifacts/builder-editor.html`. */
export const BUILDER_EDITOR_ARTIFACT = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>The editor while a published agent is edited</title>
<meta name="description" content="The editor's banner and its two states, saving the copy and saved.">
<meta name="ql:changed" content="The saved state names the copy.">
<style>
  body { margin: 0; font: 14px/1.5 -apple-system, system-ui, sans-serif; background: #fafaf9; color: #1c1917; }
  section { padding: 24px; border-bottom: 1px solid #e7e5e4; }
  .banner { padding: 10px 14px; border-radius: 6px; background: #fef3c7; }
  .banner.saved { background: #dcfce7; }
</style>
</head>
<body>
  <section id="saving" data-screen-label="Saving the copy">
    <div class="banner">Editing a copy of support-bot · the live agent keeps answering · saving…</div>
  </section>
  <section id="saved" data-screen-label="Saved">
    <div class="banner saved">Saved to the copy of support-bot · publish to swap it in</div>
  </section>
</body>
</html>
`

/**
 * A task, started by the CLI, set at its Plan: a Plan whose Interface shows
 * `artifacts/builder-editor.html`. For the browser fixtures that need a Plan with an artifact in
 * it, without walking the whole flow.
 */
export async function seedPlanWithArtifact(repo: TmpRepo, slug: string): Promise<string> {
  const folder = join(repo.repo, "docs", "plans", slug)
  const plan = join(folder, "01-plan.md")
  const agents = join(folder, "agents", "01-plan.md")
  await Bun.write(
    plan,
    replaceBody(
      await Bun.file(plan).text(),
      TASK_PLAN.replace(
        "## Approach",
        "## Interface\n\n<!-- ql:artifact builder-editor -->\n<!-- /ql:artifact -->\n\n## Approach",
      ),
    ),
  )
  await Bun.write(agents, TASK_PLAN_AGENTS)
  await mkdir(join(folder, "artifacts"), { recursive: true })
  await Bun.write(join(folder, "artifacts", "builder-editor.html"), BUILDER_EDITOR_ARTIFACT)
  return folder
}
