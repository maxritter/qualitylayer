import { afterAll, describe, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { realCtx } from "../../src/ctx.ts"
import { factoryRoute } from "../../src/server/factory-routes.ts"

const root = realpathSync(await mkdtemp(join(tmpdir(), "ql-factory-dry-run-")))
const home = join(root, "ql-home")
const ctx = realCtx({
  cwd: root,
  env: { HOME: root, QUALITYLAYER_HOME: home, PATH: process.env.PATH },
})
afterAll(() => rm(root, { recursive: true, force: true }))

async function dryRun(payload: Record<string, unknown>) {
  const url = new URL("http://127.0.0.1:3456/api/factories/automations/test")
  const req = new Request(url, {
    method: "POST",
    body: JSON.stringify(payload),
    headers: { "content-type": "application/json" },
  })
  const res = await factoryRoute({ ctx, mayChange: true, humanSessionId: null }, req, url)
  if (!res) throw new Error("route not matched")
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

describe("automation Test trigger on a built-in factory", () => {
  test.each([
    ["ql/continuous-pr-maintainer", "maintain"],
    ["ql/watcher", "watch"],
  ])("%s dry-runs from All repositories and turns nothing on", async (factoryId, automationId) => {
    const res = await dryRun({ projectId: "", checkoutId: "", factoryId, automationId })
    expect(res.status).toBe(200)
    expect(res.body.matched).toBe(true)
    expect(typeof res.body.targetStage).toBe("string")
    // A dry run writes no per-project activation state anywhere under the home.
    const projects = await readdir(join(home, "projects")).catch(() => [] as string[])
    expect(projects).toEqual([])
  })

  test("a repository factory still needs its repository", async () => {
    const res = await dryRun({ factoryId: "local/my-flow", automationId: "pr-watch" })
    expect(res.status).toBe(400)
  })
})
