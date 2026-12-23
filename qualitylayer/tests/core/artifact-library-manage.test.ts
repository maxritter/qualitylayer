import { afterAll, expect, test } from "bun:test"
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { parseLastingConfig, readLasting } from "../../src/core/artifact/lasting.ts"
import { draftOnArtifact, keepArtifact } from "../../src/core/artifact/lasting-write.ts"
import { libraryRevision, manageLibrary } from "../../src/core/artifact/library-manage.ts"
import { config, page, type Repo, type World, world } from "../helpers/lastingWorld.ts"

const worlds: World[] = []
afterAll(async () => {
  for (const w of worlds) await w.cleanup()
})
const base = ".qualitylayer/artifacts/model"
async function fresh(source = false) {
  const w = await world()
  worlds.push(w)
  const repo = await w.repo("site")
  await repo.write({
    [`${base}/artifact.json`]: config(source ? { source: "app" } : {}),
    [`${source ? "app" : base}/index.html`]: page(
      "Home",
      "<h1>Home</h1>",
      '<link rel="stylesheet" href="style.css">',
    ),
    [`${source ? "app" : base}/settings.html`]: page(
      "Settings",
      "Settings",
      '<link rel="stylesheet" href="style.css">',
    ),
    [`${source ? "app" : base}/style.css`]: "body { color: black; }",
  })
  return { w, repo }
}
async function revision(repo: Repo, name = "model") {
  const read = await readLasting(repo.dir, name, { includeDeleted: true })
  if (!read.ok) throw new Error(read.error.message)
  const value = await libraryRevision(read.data)
  if (!value.ok) throw new Error(value.error.message)
  return value.data
}

test("rename retains identity, source, task ancestry, pages and all unrelated staged work", async () => {
  const { repo } = await fresh(true)
  await repo.write({
    [`${base}/artifact.json`]: config({
      source: "app",
      extensions: { ownerNote: "Keep this metadata" },
    }),
  })
  const task = await repo.task("Change the header")
  const drafted = await draftOnArtifact(task, { artifact: "model" })
  expect(drafted.ok).toBe(true)
  await repo.write({ "unrelated.txt": "still staged" })
  await repo.git("add", "unrelated.txt")
  const staged = await repo.git("diff", "--cached")
  const renamed = await manageLibrary(repo.ctx, repo.dir, "model", {
    action: "rename",
    expected: await revision(repo),
    title: "Navigation",
    purpose: "App navigation",
  })
  expect(renamed.ok).toBe(true)
  const saved = await readLasting(repo.dir, "model")
  expect(saved.ok && saved.data.config).toEqual({
    v: 1,
    title: "Navigation",
    purpose: "App navigation",
    source: "app",
  })
  expect(saved.ok && saved.data.pages).toEqual(["index.html", "settings.html"])
  expect(await repo.git("diff", "--cached")).toBe(staged)
  expect(drafted.ok && drafted.data.draftOn.artifact).toBe("model")
  expect(await readFile(join(repo.dir, "app/index.html"), "utf8")).toContain("Home")
  expect(
    JSON.parse(await readFile(join(repo.dir, base, "artifact.json"), "utf8")).extensions,
  ).toEqual({ ownerNote: "Keep this metadata" })
})

test("archive keeps links readable and blocks new drafts until restore", async () => {
  const { repo } = await fresh()
  const archived = await manageLibrary(repo.ctx, repo.dir, "model", {
    action: "archive",
    expected: await revision(repo),
  })
  expect(archived.ok).toBe(true)
  const read = await readLasting(repo.dir, "model")
  expect(read.ok && read.data.config.archivedAt).toBeGreaterThan(0)
  const task = await repo.task("Try an archived base")
  const draft = await draftOnArtifact(task, { artifact: "model" })
  expect(!draft.ok && draft.error.message).toContain("archived")
  const restored = await manageLibrary(repo.ctx, repo.dir, "model", {
    action: "restore",
    expected: await revision(repo),
  })
  expect(restored.ok).toBe(true)
  expect((await draftOnArtifact(task, { artifact: "model" })).ok).toBe(true)
})

test("delete requires confirmation for active drafts, retains protected source and is recoverable", async () => {
  const { repo } = await fresh(true)
  const before = await readFile(join(repo.dir, "app/index.html"), "utf8")
  const expected = await revision(repo)
  const refused = await manageLibrary(
    repo.ctx,
    repo.dir,
    "model",
    { action: "delete", expected },
    { inUse: ["Header work"] },
  )
  expect(!refused.ok && refused.error.message).toContain("Header work")
  const deleted = await manageLibrary(
    repo.ctx,
    repo.dir,
    "model",
    { action: "delete", expected, confirmInUse: true },
    { inUse: ["Header work"] },
  )
  expect(deleted.ok).toBe(true)
  expect((await readLasting(repo.dir, "model")).ok).toBe(false)
  expect(await readFile(join(repo.dir, "app/index.html"), "utf8")).toBe(before)
  const record = await readLasting(repo.dir, "model", { includeDeleted: true })
  expect(record.ok && record.data.config.deletedAt).toBeGreaterThan(0)
  expect(
    (
      await manageLibrary(repo.ctx, repo.dir, "model", {
        action: "restore",
        expected: await revision(repo),
      })
    ).ok,
  ).toBe(true)
  expect((await readLasting(repo.dir, "model")).ok).toBe(true)
})

test("stale metadata and non-entry source edits reject a write without losing the newer bytes", async () => {
  const { repo } = await fresh(true)
  const expected = await revision(repo)
  await repo.write({ "app/style.css": "body { color: red; background: white; }" })
  const stale = await manageLibrary(repo.ctx, repo.dir, "model", { action: "archive", expected })
  expect(!stale.ok && stale.error.message).toContain("changed since")
  expect((await readLasting(repo.dir, "model")).ok).toBe(true)
  const current = await revision(repo)
  const results = await Promise.all([
    manageLibrary(repo.ctx, repo.dir, "model", { action: "archive", expected: current }),
    manageLibrary(repo.ctx, repo.dir, "model", {
      action: "rename",
      expected: current,
      title: "Concurrent",
      purpose: "New",
    }),
  ])
  expect(results.filter((result) => result.ok)).toHaveLength(1)
  expect(await readFile(join(repo.dir, "app/style.css"), "utf8")).toContain("red")
})

test("copies are independent and name/title collisions never overwrite another artifact", async () => {
  const { w, repo } = await fresh(true)
  const target = await w.repo("other")
  const copied = await manageLibrary(
    repo.ctx,
    repo.dir,
    "model",
    {
      action: "copy",
      expected: await revision(repo),
      project: target.ref.id,
      name: "navigation",
      title: "Navigation",
      purpose: "Reuse",
    },
    { destination: target.dir },
  )
  expect(copied.ok && copied.data.result?.path).toBe(".qualitylayer/artifacts/navigation")
  const targetRead = await readLasting(target.dir, "navigation")
  expect(targetRead.ok && targetRead.data.config.source).toBeUndefined()
  expect(targetRead.ok && targetRead.data.pages).toHaveLength(2)
  await repo.write({ "app/style.css": "changed independently" })
  expect(
    await readFile(join(target.dir, ".qualitylayer/artifacts/navigation/style.css"), "utf8"),
  ).toContain("black")
  const collision = await manageLibrary(
    repo.ctx,
    repo.dir,
    "model",
    {
      action: "copy",
      expected: await revision(repo),
      project: target.ref.id,
      name: "another",
      title: "navigation",
      purpose: "Collision",
    },
    { destination: target.dir },
  )
  expect(!collision.ok && collision.error.message).toContain("title already exists")
})

test("saving selected pages carries dependencies, keeps the working source and validates selections", async () => {
  const { repo } = await fresh(true)
  const result = await keepArtifact(repo.ctx, repo.dir, join(repo.dir, "app"), {
    name: "settings-only",
    title: "Settings",
    purpose: "Selected page",
    where: "repository",
    pages: ["settings.html"],
  })
  expect(result.ok).toBe(true)
  const read = await readLasting(repo.dir, "settings-only")
  expect(read.ok && read.data.pages).toEqual(["settings.html"])
  expect(
    await readFile(join(repo.dir, ".qualitylayer/artifacts/settings-only/style.css"), "utf8"),
  ).toContain("black")
  expect(await readFile(join(repo.dir, "app/index.html"), "utf8")).toContain("Home")
  for (const pages of [[], ["../secret.html"], ["missing.html"]]) {
    const invalid = await keepArtifact(repo.ctx, repo.dir, join(repo.dir, "app"), {
      name: "invalid",
      title: "Bad",
      purpose: "",
      where: "repository",
      pages,
    })
    expect(invalid.ok).toBe(false)
  }
})

test("metadata timestamps and symlinked registry paths are refused", async () => {
  for (const value of [-1, "now", 0, 1.5])
    expect(parseLastingConfig(config({ archivedAt: value })).ok).toBe(false)
  const { repo } = await fresh()
  const expected = await revision(repo)
  await symlink(
    join(repo.dir, "README.md"),
    join(repo.dir, ".qualitylayer/artifacts/.library-lock"),
  )
  const result = await manageLibrary(repo.ctx, repo.dir, "model", { action: "archive", expected })
  expect(!result.ok && result.error.message).toContain("symbolic link")
  expect(await readFile(join(repo.dir, "README.md"), "utf8")).toContain("site")
})

test("the project cap counts archived and recoverable deleted artifacts and refuses an extra copy", async () => {
  const { repo } = await fresh(true)
  for (let i = 1; i < 1000; i++) {
    const folder = join(repo.dir, ".qualitylayer/artifacts", `sample-${i}`)
    await mkdir(folder)
    await writeFile(
      join(folder, "artifact.json"),
      config({
        title: `Sample ${i}`,
        source: "app",
        ...(i % 2 ? { archivedAt: 1 } : { deletedAt: 1 }),
      }),
    )
  }
  const result = await keepArtifact(repo.ctx, repo.dir, join(repo.dir, "app"), {
    name: "overflow",
    title: "Overflow",
    purpose: "",
    where: "repository",
  })
  expect(!result.ok && result.error.message).toContain("1000 Library artifacts")
  expect((await readLasting(repo.dir, "overflow")).ok).toBe(false)
  expect((await readLasting(repo.dir, "model")).ok).toBe(true)
})
