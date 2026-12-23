// Visuals through the real binary: a UI task cannot pass the Plan gate without an artifact,
// `artifact new` draws one the Plan can show, and the App hands the file out as data for its sandbox.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { runAgent, taskFolder, writePlanBody } from "../helpers/scriptedAgent.ts"
import { TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
let cockpit: Cockpit | null = null

beforeAll(async () => {
  await ensureBuilt()
})

afterEach(async () => {
  await cockpit?.kill()
  cockpit = null
  repo?.cleanup()
})

const withInterface = (name: string) =>
  TASK_PLAN.replace(
    "## Approach",
    `## Interface\n\n<!-- ql:artifact ${name} -->\n<!-- /ql:artifact -->\n\n## Approach`,
  )

/** A task in Plan. */
async function planning(ui = false) {
  repo = await tmpRepo()
  const trace = await runAgent(repo, "add a settings page", { stopAt: "plan", ui })
  const dir = taskFolder(repo.repo, trace.taskSlug)
  return { trace, dir }
}

describe("a UI task's Plan", () => {
  test("`artifact new` draws one the Plan can show, and the gate opens", async () => {
    const { dir, trace } = await planning(true)
    const made = await repo.run([
      "artifact",
      "new",
      "settings",
      "--task",
      trace.taskSlug,
      "--purpose",
      "The settings screen",
    ])
    expect(made.json.ok).toBe(true)
    const html = await Bun.file(join(dir, "artifacts", "settings.html")).text()
    expect(html).toContain("<!doctype html>")
    expect(html).not.toMatch(/https?:\/\//)

    await writePlanBody(repo.repo, trace.taskSlug, withInterface("settings"), TASK_PLAN_AGENTS)
    expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
  })

  test("`artifact new` makes an artifact at any step, once per name", async () => {
    repo = await tmpRepo()
    const trace = await runAgent(repo, "add a settings page")
    const dir = taskFolder(repo.repo, trace.taskSlug)
    const args = ["artifact", "new", "settings", "--task", trace.taskSlug, "--purpose", "Settings"]
    expect((await repo.run(args)).json.ok).toBe(true)
    expect(await Bun.file(join(dir, "artifacts", "settings.html")).exists()).toBe(true)
    expect((await repo.run(args)).json.ok).toBe(false)
  })

  test("the App hands an artifact out as JSON, never as a page of its own origin", async () => {
    const { trace } = await planning()
    expect(
      (
        await repo.run([
          "artifact",
          "new",
          "flow",
          "--task",
          trace.taskSlug,
          "--purpose",
          "The flow",
        ])
      ).json.ok,
    ).toBe(true)
    cockpit = await startCockpit(repo)
    const listed = await cockpit.json("/api/tasks")
    const id = encodeURIComponent((listed.tasks as { id: string }[])[0]?.id ?? "")
    const response = await cockpit.api(
      `/api/tasks/${id}/artifact/${encodeURIComponent("artifacts/flow.html")}`,
    )
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toContain("application/json")
    expect(((await response.json()) as { html: string }).html).toContain("<title>Flow</title>")
    const direct = await fetch(
      `${cockpit.base}/docs/plans/${trace.taskSlug}/artifacts/flow.html?token=${cockpit.token}`,
    )
    expect(await direct.text()).toContain('<div id="root">')
  })
})
