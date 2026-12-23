import { expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { builtinComponentMap } from "../../src/core/factory/components/resolve.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask, registerProject, taskDocPath } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { taskDetail } from "../../src/server/api-detail.ts"

test("a factory task's detail projects every ql-data fence, falling back when a component is missing", async () => {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "ql-sections-")))
  try {
    const cwd = join(root, "one")
    const ctx = realCtx({
      cwd,
      env: {
        HOME: root,
        QUALITYLAYER_HOME: join(root, "home"),
        PATH: process.env.PATH,
        QUALITYLAYER_NO_COCKPIT: "1",
      },
    })
    await ctx.fs.mkdir(cwd)
    await ctx.git.run(cwd, ["init", "-q"])
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw Error(repo.error.message)
    await registerProject(ctx, repo.data)
    const task = await createTask(ctx, repo.data, "Sections")
    const id = `${repo.data.id}~${task.slug}`
    const before = await taskDetail(ctx, id)
    expect(before.ok && before.data.componentSections).toBeUndefined()

    const builtins = [...builtinComponentMap().values()].map((c) => c.descriptor)
    await ctx.fs.writeFile(
      taskDocPath(task, "plan"),
      `${await ctx.fs.readFile(taskDocPath(task, "plan"))}\n# Plan\n\n` +
        '```ql-data local/missing\n{"a":1}\n```\n\n```ql-data local/broken\n{oops\n```\n' +
        builtins.map(({ ref }) => `\n\`\`\`ql-data ${ref}\n{"title":"x"}\n\`\`\`\n`).join(""),
    )
    const detail = await taskDetail(ctx, id)
    if (!detail.ok) throw Error(detail.error.message)
    const sections = detail.data.componentSections ?? []
    expect(sections.map((s) => s.component)).toEqual([
      "local/missing",
      "local/broken",
      ...builtins.map((d) => d.ref),
    ])
    expect(sections[0]).toMatchObject({
      title: "local/missing",
      componentDigest: "",
      render: { tier: 1, tree: [] },
      data: { a: 1 },
      readOnly: true,
    })
    expect(sections[1]).toMatchObject({ title: "local/broken", data: null })
    for (const [index, descriptor] of builtins.entries())
      expect(sections[index + 2]).toMatchObject({
        title: descriptor.title || descriptor.ref,
        data: { title: "x" },
        readOnly: true,
      })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
