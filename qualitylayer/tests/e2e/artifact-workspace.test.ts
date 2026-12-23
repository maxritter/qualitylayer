import { afterEach, expect, test } from "bun:test"
import { join } from "node:path"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo | undefined
afterEach(() => repo?.cleanup())
const page = (title: string) =>
  `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="A welcome flow"></head><body><h1>${title}</h1></body></html>`

test("native CLI imports, reads, edits, copies, exports, deletes and restores artifact sources without a Claude service", async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  const source = join(repo.root, "welcome.html")
  await Bun.write(source, page("Welcome"))
  const run = async (...args: string[]) => {
    const reply = await repo?.run(["artifact", ...args, "--json"])
    if (reply?.code !== 0) throw new Error(reply?.stdout ?? "No reply")
    return reply.json
  }
  const created = await run("push", "welcome", "--from", source, "--if-match", "0", "--project")
  const read = await run("inspect", "welcome", "--project")
  expect(read.html).toBe(page("Welcome"))
  expect(read.revision).toBe(created.revision)
  const edited = await run(
    "metadata",
    "welcome",
    "--title",
    "Begin here",
    "--if-match",
    String(read.revision),
    "--project",
  )
  const stale = await repo.run([
    "artifact",
    "delete",
    "welcome",
    "--if-match",
    String(read.revision),
    "--project",
    "--json",
  ])
  expect(stale.code).not.toBe(0)
  expect(stale.stdout).toContain("changed since it was read")
  await run(
    "copy",
    "welcome",
    "--to",
    "alternative",
    "--if-match",
    String(edited.revision),
    "--project",
  )
  const list = await run("list")
  expect((list.project_artifacts as unknown[]).length).toBe(2)
  const out = join(repo.root, "export.html")
  await run("export", "alternative", "--out", out, "--project")
  expect(await Bun.file(out).text()).toContain("Begin here")
  const checked = await run("check", "welcome", "--project")
  expect(checked).toMatchObject({ valid: true, verification: "source only" })
  await run("delete", "welcome", "--if-match", String(edited.revision), "--project")
  const history = await run("history", "welcome", "--project")
  const revision = (history.revisions as { id: string }[])[0]
  await run("restore", "welcome", "--revision", revision?.id ?? "", "--if-match", "0", "--project")
  const restored = await run("inspect", "welcome", "--project")
  expect(String(restored.html)).toContain("Begin here")
  expect(await repo.git(["status", "--porcelain"])).not.toContain("docs/artifacts")
})
