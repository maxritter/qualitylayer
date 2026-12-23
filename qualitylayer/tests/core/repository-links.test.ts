// A repository's own factories, components and pages are read from the repository only: a folder that
// is a link is named and refused, whatever it points to. The checkout itself may lie behind a link.

import { afterEach, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { cp, mkdir, mkdtemp, readdir, realpath, rename, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { componentCmd } from "../../src/cli/commands/component.ts"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import {
  discoverFactoriesForCheckout,
  listComponentsForCheckout,
  loadFactoryForCheckout,
  pinFactoryClosureForCheckout,
  resolveComponent,
} from "../../src/core/factory/index.ts"
import { realCtx } from "../../src/ctx.ts"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const scope = { projectId: "shop", checkoutId: "here" }
const WORDS = "words that lie outside"

/** A repository with the factory `acme` and the component `sql-guard`, both read from disk. */
async function repository() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-links-")))
  roots.push(root)
  const cwd = join(root, "shop")
  await mkdir(cwd, { recursive: true })
  const at = (dir: string) =>
    realCtx({
      cwd: dir,
      env: {
        HOME: root,
        QUALITYLAYER_HOME: join(root, "ql"),
        PATH: process.env.PATH,
        QUALITYLAYER_NO_BROWSER: "1",
      },
    })
  const ctx = at(cwd)
  await ctx.git.run(cwd, ["init", "-q"])
  expect((await factoryCmd(ctx, ["init", "acme"])).ok).toBe(true)
  expect((await componentCmd(ctx, ["init", "sql-guard", "--kind", "check"])).ok).toBe(true)
  const outside = join(root, "outside")
  return { root, cwd, ctx, at, outside }
}

type Repository = Awaited<ReturnType<typeof repository>>

async function read({ ctx, cwd }: Repository) {
  const factory = await loadFactoryForCheckout(ctx, cwd, { ...scope, factoryId: "acme" })
  const component = await resolveComponent(ctx, cwd, scope, "local/sql-guard")
  const listed = (await listComponentsForCheckout(ctx, cwd, scope)).filter(
    (each) => each.origin === "local",
  )
  const found = (await discoverFactoriesForCheckout(ctx, cwd, "shop", false)).entries
  return { factory, component, listed, found }
}

/** The folder moves outside the repository, with a file only the outside has, and a link takes its place. */
async function linkOut({ cwd, ctx, outside }: Repository, relDir: string) {
  await rename(join(cwd, relDir), outside)
  await ctx.fs.writeFile(join(outside, "words.md"), WORDS)
  await symlink(outside, join(cwd, relDir), "junction")
}

for (const relDir of [
  ".qualitylayer",
  ".qualitylayer/components",
  ".qualitylayer/components/sql-guard",
]) {
  test(`a component behind the link ${relDir} is named and not read`, async () => {
    const f = await repository()
    await linkOut(f, relDir)
    const { component, listed } = await read(f)
    expect(Object.keys(component?.rawFiles ?? {})).toEqual([])
    for (const shown of [component?.descriptor, listed[0]]) {
      expect(shown?.valid).toBe(false)
      expect(shown?.diagnostics.map((each) => [each.code, each.file])).toEqual([
        ["ql.link", relDir],
      ])
    }
    expect(listed).toHaveLength(1)
    const said = await componentCmd(f.ctx, ["validate"])
    expect(said.ok).toBe(false)
    expect(JSON.stringify(said)).toContain(`${relDir} is a link`)
  })
}

for (const relDir of [
  ".qualitylayer",
  ".qualitylayer/factories",
  ".qualitylayer/factories/acme",
  ".qualitylayer/factories/acme/stages",
]) {
  test(`a factory behind the link ${relDir} is named and starts nothing`, async () => {
    const f = await repository()
    await mkdir(join(f.cwd, ".qualitylayer/factories/acme/stages"), { recursive: true })
    await linkOut(f, relDir)
    const { factory, found } = await read(f)
    expect(JSON.stringify(factory.rawFiles)).not.toContain(WORDS)
    expect(factory.spec.valid).toBe(false)
    expect(factory.spec.diagnostics[0]).toMatchObject({ code: "ql.link", file: relDir })
    expect(found.map((each) => each.valid)).toEqual([false])
    const pinned = pinFactoryClosureForCheckout(
      f.ctx,
      f.cwd,
      {
        ref: { ...scope, factoryId: "acme" },
        definitionDigest: "",
        overlayRevision: "",
        parameters: {},
      },
      { kind: "manual", by: "cli" },
    )
    await expect(pinned).rejects.toThrow(`${relDir} is a link`)
  })
}

test("nothing is written through a link either", async () => {
  const f = await repository()
  for (const folder of ["factories", "components"]) {
    await rm(join(f.cwd, ".qualitylayer", folder), { recursive: true })
    await mkdir(join(f.outside, folder), { recursive: true })
    await symlink(join(f.outside, folder), join(f.cwd, ".qualitylayer", folder), "junction")
  }
  await Promise.allSettled([
    factoryCmd(f.ctx, ["init", "new"]),
    componentCmd(f.ctx, ["init", "new", "--kind", "check"]),
  ])
  expect(await readdir(join(f.outside, "factories"))).toEqual([])
  expect(await readdir(join(f.outside, "components"))).toEqual([])
})

test("a checkout behind a link, and a worktree, read as any other", async () => {
  const f = await repository()
  const link = join(f.root, "linked-home")
  await symlink(f.root, link, "junction")
  const behind = join(link, "shop")
  for (const args of [
    ["config", "user.email", "test@example.com"],
    ["config", "user.name", "Test"],
    ["add", "-f", ".qualitylayer/factories", ".qualitylayer/components"],
    ["commit", "-qm", "factories"],
    ["worktree", "add", "-q", join(f.root, "tree")],
  ])
    expect((await f.ctx.git.run(f.cwd, args)).code).toBe(0)
  expect(existsSync(join(f.root, "tree/.qualitylayer/factories/acme"))).toBe(true)
  await cp(f.cwd, join(f.root, "plain"), { recursive: true })
  for (const cwd of [behind, join(f.root, "tree"), join(f.root, "plain")]) {
    const { factory, component, listed, found } = await read({ ...f, cwd, ctx: f.at(cwd) })
    expect(factory.spec.valid).toBe(true)
    expect(component?.descriptor.valid).toBe(true)
    expect([listed.length, found.length]).toEqual([1, 1])
  }
})
