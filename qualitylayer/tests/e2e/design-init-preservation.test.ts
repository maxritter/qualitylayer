import { expect, test } from "bun:test"
import { mkdir, readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { realCtx } from "../../src/ctx.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

async function snapshot(dir: string) {
  const files = await readdir(dir, { recursive: true, withFileTypes: true })
  return Object.fromEntries(
    await Promise.all(
      files
        .filter((f) => f.isFile())
        .map(async (f) => {
          const path = join(f.parentPath, f.name)
          return [path, await readFile(path, "utf8")]
        }),
    ),
  )
}

test("repeating design init preserves all saved screens, flows and Library files via CLI and App", async () => {
  const repo = await tmpRepo()
  try {
    expect((await repo.run(["task", "start", "Inspect a booking draft", "--app"])).code).toBe(0)
    const resolved = await resolveRepo(realCtx({ env: repo.env, cwd: repo.repo }))
    if (!resolved.ok) throw Error(resolved.error.message)
    const name = "family-booking"
    const library = join(repo.repo, ".qualitylayer/artifacts")
    const dir = join(library, name)
    const init = ["design", "init", name]
    expect((await repo.run(init)).code).toBe(0)
    const ops = [
      ...["review", "complete"].map((id) => ({
        op: "addScreen",
        screen: { id: "scr_" + id, name: id, root: { kind: "stack", id } },
      })),
      {
        op: "updateFlow",
        id: "flw_main",
        patch: {
          steps: ["home", "review", "complete"].map((id) => ({ id, screenId: "scr_" + id })),
        },
      },
    ]
    expect((await repo.run(["design", "apply", name, "--ops", JSON.stringify(ops)])).code).toBe(0)
    const before = await snapshot(dir)
    expect(Object.keys(before).some((path) => path.endsWith("scr_complete.json"))).toBe(true)
    const duplicate = await repo.run([...init, "--title", "Overwrite"])
    expect(duplicate.code).not.toBe(0)
    expect(duplicate.json).toMatchObject({
      ok: false,
      error: { code: "held", message: expect.stringContaining("design inspect family-booking") },
    })
    expect(await snapshot(dir)).toEqual(before)
    const app = await startCockpit(repo)
    try {
      const api = `/api/projects/${encodeURIComponent(resolved.data.id)}/artifacts/${name}/design`
      expect(
        await app.json(api + "/init", { method: "POST", body: JSON.stringify({ title: "Reset" }) }),
      ).toMatchObject({ ok: false, error: { code: "held" } })
      expect(await snapshot(dir)).toEqual(before)
      expect(await app.json(api + "/inspect")).toMatchObject({
        ok: true,
        model: { screens: { scr_review: { name: "review" }, scr_complete: { name: "complete" } } },
      })
    } finally {
      await app.stop()
    }
    await mkdir(join(library, "existing-page"))
    await Bun.write(join(library, "existing-page", "index.html"), "<title>Keep</title>")
    const page = await snapshot(join(library, "existing-page"))
    expect((await repo.run(["design", "init", "existing-page"])).code).not.toBe(0)
    expect(await snapshot(join(library, "existing-page"))).toEqual(page)
  } finally {
    repo.cleanup()
  }
}, 30000)
