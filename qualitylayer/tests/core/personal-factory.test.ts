// A factory in the person's own ~/.qualitylayer/factories/: every repository can use it, and none can
// change what it runs. Real files in a temporary home and repository.

import { afterAll, expect, test } from "bun:test"
import { appendFile, cp, mkdir, mkdtemp, realpath, rename, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { copyFactory } from "../../src/core/factory/eject.ts"
import { factoryEngine } from "../../src/core/factory/index.ts"
import { realCtx } from "../../src/ctx.ts"
import { taskFactoryProblem } from "../../src/server/api-projects.ts"

const SOURCES = join(import.meta.dir, "../../src/ui/demo/factories")
const CARD = join(import.meta.dir, "../../../factory/examples/api-diff-card")

const root = await realpath(await mkdtemp(join(tmpdir(), "ql-personal-")))
afterAll(() => rm(root, { recursive: true, force: true }))

test("a personal factory runs its own files in every repository, and a repository's of its name wins", async () => {
  const repo = join(root, "repo")
  const home = join(root, "home", ".qualitylayer")
  const own = join(home, "factories", "mae")
  const theirs = join(repo, ".qualitylayer")
  await mkdir(theirs, { recursive: true })
  Bun.spawnSync(["git", "init", "-q"], { cwd: repo })
  await cp(join(SOURCES, "acme-delivery"), own, { recursive: true })
  await cp(CARD, join(own, "components/api-diff-card"), { recursive: true })
  // The repository brings a component of the same name with other content.
  await cp(CARD, join(theirs, "components/api-diff-card"), { recursive: true })
  await appendFile(join(theirs, "components/api-diff-card/component.yaml"), "\n# another one\n")

  const ctx = realCtx({ cwd: repo, env: { ...process.env, HOME: home, QUALITYLAYER_HOME: home } })
  const found = await factoryEngine.discoverFactories(ctx, repo, "here")
  const listed = () => found.entries.find(({ id }) => id === "mae")
  expect(listed()).toMatchObject({ personal: true, valid: true })
  const ref = { projectId: "here", checkoutId: found.checkoutId, factoryId: "mae" }
  const load = async () => (await factoryEngine.loadFactory(ctx, ref)).spec
  const { components, relDir } = await load()
  expect(relDir).toBe("~/.qualitylayer/factories/mae")

  // A copy takes the component along; beside another one of that name it stops instead.
  const copy = { root: repo, ref, target: "team", overwrite: false }
  await expect(copyFactory(ctx, copy)).rejects.toThrow("Another component")
  await rm(join(theirs, "components"), { recursive: true })
  await copyFactory(ctx, copy)
  const team = await factoryEngine.loadFactory(ctx, { ...ref, factoryId: "team" })
  expect(team.spec.components).toEqual(components)
  // A trigger that is on holds for the component it runs too, not for the factory's own files alone.
  await appendFile(join(theirs, "components/api-diff-card/component.yaml"), "\n# changed\n")
  const changed = await factoryEngine.loadFactory(ctx, { ...ref, factoryId: "team" })
  expect(changed.treeDigest).not.toBe(team.treeDigest)

  // Without its own component the repository's never stands in.
  await rename(join(own, "components"), join(root, "components"))
  expect((await load()).valid).toBe(false)
  await symlink(join(root, "components"), join(own, "components"))
  expect((await load()).valid).toBe(false)
  await rm(join(own, "components"))
  await rename(join(root, "components"), join(own, "components"))
  expect(await taskFactoryProblem(ctx, "", "mae", [])).toBeNull()

  await cp(join(SOURCES, "pr-watcher"), join(home, "factories", "watch"), { recursive: true })
  const watch = await factoryEngine.loadFactory(ctx, { ...ref, factoryId: "watch" })
  expect(watch.spec.diagnostics.map(({ code }) => code)).toContain("ql.personal-trigger")

  await cp(join(SOURCES, "acme-bugfix"), join(theirs, "factories", "mae"), { recursive: true })
  expect((await load()).relDir).toBe(".qualitylayer/factories/mae")
})
