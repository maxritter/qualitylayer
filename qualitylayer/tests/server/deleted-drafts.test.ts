import { expect, test } from "bun:test"
import { join } from "node:path"
import { artifactsOverview } from "../../src/server/artifact-library-listing.ts"
import {
  artifactWorkspaceRead,
  artifactWorkspaceWrite,
} from "../../src/server/artifacts-workspace.ts"
import { page, world } from "../helpers/lastingWorld.ts"

test("a folder in the old place that changed since it was read is not moved, nor another in its name", async () => {
  const w = await world({ offline: true })
  try {
    const repo = await w.repo("old-folder")
    const task = await repo.task("Plan")
    const id = `${repo.ref.id}~${task.slug}`
    const file = "design/flow/index.html"
    const at = (root: string, name: string) => join(task.dir, root, "flow", name)
    await Bun.write(at("design", "index.html"), page("Booking"))
    await Bun.write(at("design", ".asset"), "A")
    const read = await artifactWorkspaceRead(repo.ctx, "task", id, file, "source", true)
    if (!read.ok) throw new Error(read.error.message)
    const { folderRevision } = read.data as { folderRevision: string }
    await Bun.write(at("design", ".asset"), "B")
    const change = { action: "deleteDraft", expected: folderRevision }
    const gone = await artifactWorkspaceWrite(repo.ctx, "task", id, file, change)
    expect(gone).toMatchObject({ ok: false })
    expect(await Bun.file(at("artifacts", "index.html")).exists()).toBe(false)
    expect(await Bun.file(at("design", "index.html")).exists()).toBe(true)
  } finally {
    await w.cleanup()
  }
})

test("task and project folders keep separate recovery entries and refuse changed dependencies", async () => {
  const w = await world({ offline: true })
  try {
    const repo = await w.repo("book")
    const task = await repo.task("Plan")
    for (const scope of ["task", "project"] as const) {
      const target = scope === "task" ? task.dir : join(repo.dir, "docs")
      const id = scope === "task" ? `${repo.ref.id}~${task.slug}` : repo.ref.id
      const file = scope === "task" ? "artifacts/flow/index.html" : "docs/artifacts/flow/index.html"
      const path = join(target, "artifacts/flow")
      await Bun.write(join(path, "index.html"), page("Booking"))
      await Bun.write(join(path, ".asset"), "A")
      const read = async () => {
        const r = await artifactWorkspaceRead(repo.ctx, scope, id, file, "source", true)
        if (!r.ok) throw new Error(r.error.message)
        return (r.data as { folderRevision: string }).folderRevision
      }
      const act = (action: string, expected: string) =>
        artifactWorkspaceWrite(repo.ctx, scope, id, file, { action, expected })
      const original = await read()
      expect(original).toMatch(/^[a-f0-9]{64}$/)
      await Bun.write(join(path, ".asset"), "B")
      expect((await act("deleteDraft", original)).ok).toBe(false)
      const next = await read()
      if (scope === "task") {
        const plan = join(task.dir, "01-plan.md")
        const before = await Bun.file(plan)
          .text()
          .catch(() => "")
        await Bun.write(join(path, "two.html"), page("Two"))
        await Bun.write(
          plan,
          `${before}\n<!-- ql:artifact artifacts/flow/two.html -->\n<!-- /ql:artifact -->\n`,
        )
        expect((await act("deleteDraft", await read())).ok).toBe(false)
        await Bun.write(plan, before)
      }
      const removed = await act("deleteDraft", scope === "task" ? await read() : next)
      if (!removed.ok) throw new Error(removed.error.message)
      const key = (removed.data as { revision: string }).revision
      const all = await artifactsOverview(repo.ctx)
      if (!all.ok) throw new Error(all.error.message)
      const rows = all.data.projects[0]?.deletedDrafts
      expect(rows).toHaveLength(1)
      expect(rows?.[0]).toMatchObject({ file, managerRevision: key, title: "Booking" })
      expect((await act("restoreDraft", key)).ok).toBe(true)
      expect(await Bun.file(join(path, ".asset")).text()).toBe("B")
      expect((await act("restoreDraft", key)).ok).toBe(false)
    }
  } finally {
    await w.cleanup()
  }
})
