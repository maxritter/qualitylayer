// The code beside a review's drafted comment comes from the reviewed commit, never from the checkout.
import { afterEach, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { realCtx } from "../../src/ctx.ts"
import { codeAt } from "../../src/server/reviewed-code.ts"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true })
})

test("the reviewed commit's lines are read, and nothing outside the repository", async () => {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "reviewed-code-")))
  roots.push(root)
  const ctx = realCtx({ cwd: root, env: { HOME: root, PATH: process.env.PATH } })
  const git = (...args: string[]) =>
    ctx.git.run(root, ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args])
  await git("init", "-q")
  const lines = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`)
  await ctx.fs.writeFile(join(root, "a.ts"), `${lines.join("\n")}\n`)
  await git("add", "-A")
  await git("commit", "-qm", "reviewed")
  const head = (await git("rev-parse", "HEAD")).stdout.trim()
  await ctx.fs.writeFile(join(root, "a.ts"), "the person's own branch\n")

  const read = (path: string, line: number, end = line) =>
    codeAt(ctx, root, head, { path, line, end })
  expect(await read("a.ts", 10)).toEqual({
    ok: true,
    data: { path: "a.ts", start: 7, lines: lines.slice(6, 12) },
  })
  // The first line has none before it; a long range is cut to a size one can read.
  expect(await read("a.ts", 1)).toMatchObject({ data: { start: 1, lines: lines.slice(0, 3) } })
  expect(await read("a.ts", 10, 60)).toMatchObject({ data: { lines: lines.slice(6, 26) } })

  for (const path of ["", "/etc/hosts", "../a.ts", "./a.ts", "b.ts"])
    expect((await read(path, 1)).ok).toBe(false)
  for (const line of [0, -1, 61, Number.NaN]) expect((await read("a.ts", line)).ok).toBe(false)
  expect((await codeAt(ctx, root, "--help", { path: "a.ts", line: 1, end: 1 })).ok).toBe(false)
})
