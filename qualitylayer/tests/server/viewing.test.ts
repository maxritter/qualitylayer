import { expect, test } from "bun:test"
import { join } from "node:path"
import { realCtx } from "../../src/ctx.ts"
import { validateThreadContextFields } from "../../src/server/interaction-docs-validate.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { replaceBody } from "../helpers/taskDocs.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

test("viewing POST validates real headings, clears, and never rewrites task documents", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const handler = createHandler(admitted(ctx), { port: 41989, token: "viewing-test" }, new Hub())
  const call = (path: string, body?: unknown) =>
    handler(
      new Request(`http://127.0.0.1:41989${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          host: "127.0.0.1:41989",
          origin: "http://127.0.0.1:41989",
          "x-qualitylayer-token": "viewing-test",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    )
  try {
    expect((await repo.run(["task", "start", "Viewing context"], {})).code).toBe(0)
    const { tasks } = (await (await call("/api/tasks")).json()) as {
      tasks: { id: string; slug: string }[]
    }
    const task = tasks[0]
    if (!task) throw new Error("fixture task missing")
    const folder = join(repo.repo, "docs/plans", task.slug)
    const doc = join(folder, "01-plan.md")
    await Bun.write(
      doc,
      replaceBody(
        await Bun.file(doc).text(),
        "# Plan\n\n## Engineering decisions\n\nUse existing navigation.\n\n## API 中国\n\n## API 中国!\n",
      ),
    )
    await Bun.write(join(folder, "08-extra.md"), "# A file that is no step document\n")
    const before = await Bun.file(doc).text()
    const snapshot = async () => {
      const files: Record<string, string> = {}
      for await (const file of new Bun.Glob("**/*").scan({ cwd: folder, onlyFiles: true }))
        files[file] = await Bun.file(join(folder, file)).text()
      return files
    }
    const filesBefore = await snapshot()
    const route = `/api/tasks/${encodeURIComponent(task.id)}/viewing`
    for (let i = 0; i < 20; i++)
      expect(
        (await call(route, { doc: "01-plan.md", section: "engineering-decisions" })).status,
      ).toBe(200)
    for (const section of ["api-中国", "api-中国~2", "engineering-decisions"]) {
      expect(validateThreadContextFields({ section })).toBeNull()
      expect((await call(route, { doc: "01-plan.md", section })).status).toBe(200)
    }
    expect(await Bun.file(doc).text()).toBe(before)
    expect(await snapshot()).toEqual(filesBefore)
    for (const body of [
      { doc: "../secret" },
      { doc: "01-plan.md", arbitrary: "ignored" },
      { doc: "01-plan.md", page: "index.html" },
      { section: "engineering-decisions" },
      { clear: false },
      { doc: "08-extra.md" },
      { doc: "01-plan.md", section: "invented" },
      { doc: "01-plan.md", section: "bad\nwords" },
      { artifact: "missing", page: "index.html" },
      { clear: true, doc: "08-extra.md" },
    ])
      expect((await call(route, body)).status).toBe(400)
    expect((await call(route, { clear: true })).status).toBe(200)
  } finally {
    handler.close()
    repo.cleanup()
  }
})
