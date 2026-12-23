import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { realCtx } from "../../../src/ctx.ts"
import { runSetup } from "../../../src/server/setup.ts"
import { Hub } from "../../../src/server/watch.ts"
import { snapshot } from "../../helpers/homeSnapshot.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../../helpers/tmpRepo.ts"
import { seedV11Home } from "../../helpers/v11Home.ts"

let repo: TmpRepo
let requests = 0
let trap: ReturnType<typeof Bun.serve>
beforeAll(async () => {
  await ensureBuilt()
  trap = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => {
      requests++
      return new Response("Pilot's uninstaller must never be downloaded", { status: 500 })
    },
  })
}, 120_000)
afterAll(() => trap?.stop(true))
afterEach(() => {
  repo?.cleanup()
  requests = 0
})

const skillRoots = [
  ".claude/skills",
  ".agents/skills",
  ".pi/agent/skills",
  ".config/opencode/skills",
]
const skills = ["ql-artifact", "ql-manage", "ql-quality", "ql-workflow"]

async function preserved(before: Map<string, string>, settings: unknown, codex: string) {
  const after = snapshot(repo.home)
  for (const [path, value] of before) {
    if (path === ".qualitylayer" || path.startsWith(".qualitylayer/")) continue
    if (path === ".claude/settings.json" || path === ".codex/config.toml") continue
    expect(after.get(path), path).toBe(value)
  }
  const original = settings as {
    model: string
    env: Record<string, string>
    permissions: { allow: string[] }
    hooks: Record<string, unknown[]>
  }
  const current = await Bun.file(join(repo.home, ".claude/settings.json")).json()
  expect(current).toMatchObject({ model: original.model, env: original.env })
  expect(current.permissions.allow).toEqual(expect.arrayContaining(original.permissions.allow))
  for (const [event, groups] of Object.entries(original.hooks))
    expect(current.hooks[event]).toEqual(expect.arrayContaining(groups))
  expect(await Bun.file(join(repo.home, ".codex/config.toml")).text()).toContain(codex.trim())
  expect(requests).toBe(0)
}

describe("QualityLayer and Pilot Shell coexist", () => {
  for (const mode of ["CLI", "desktop setup"] as const) {
    test(`${mode}, refresh and QualityLayer uninstall preserve Pilot and install all five skills for every agent`, async () => {
      repo = await tmpRepo()
      await seedV11Home(repo.home)
      await mkdir(join(repo.home, ".pi/agent"), { recursive: true })
      await mkdir(join(repo.home, ".config/opencode"), { recursive: true })
      repo.env.QUALITYLAYER_V11_UNINSTALL_URL = `http://127.0.0.1:${trap.port}/uninstall.sh`
      const before = snapshot(repo.home)
      const settings = await Bun.file(join(repo.home, ".claude/settings.json")).json()
      const codex = await Bun.file(join(repo.home, ".codex/config.toml")).text()
      if (mode === "CLI") {
        const result = await repo.run(["install", "--cli-only"])
        expect(result.json.ok, result.stderr).toBe(true)
        expect(result.json.upgraded).toBeUndefined()
      } else {
        const app = join(repo.root, "QualityLayer-App")
        await Bun.write(join(app, "qualitylayer-cli"), "#!/bin/sh\nexit 0\n")
        await Bun.write(join(app, "qualitylayer-launcher"), "#!/bin/sh\nexit 0\n")
        const result = await runSetup(realCtx({ env: repo.env, cwd: repo.repo }), app, new Hub())
        expect(result.ok).toBe(true)
      }
      await preserved(before, settings, codex)
      for (const root of skillRoots)
        for (const skill of skills) {
          expect(
            await Bun.file(join(repo.home, root, skill, "SKILL.md")).exists(),
            `${root}/${skill}`,
          ).toBe(true)
        }
      expect((await repo.run(["install", "--refresh"])).json.ok).toBe(true)
      await preserved(before, settings, codex)
      expect((await repo.run(["uninstall", "--keep-data"])).json.ok).toBe(true)
      await preserved(before, settings, codex)
    })
  }
})
