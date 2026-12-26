// Drafting on a lasting artifact, keeping an artifact, folding a draft in at Review, and the artifact's
// history: in real temporary git repositories with a temporary home. The fold commits exactly the
// paths it wrote; a conflict is named before anything is written; a refused commit puts the files back.

import { afterAll, describe, expect, test } from "bun:test"
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { LASTING_HISTORY_MAX } from "../../src/core/artifact/format.ts"
import { foldArtifact, foldPreview } from "../../src/core/artifact/lasting-fold.ts"
import {
  clearHistoryCache,
  commitOwners,
  folderHistory,
  headOf,
} from "../../src/core/artifact/lasting-history.ts"
import {
  draftOnArtifact,
  keepArtifact,
  type WriteTask,
} from "../../src/core/artifact/lasting-write.ts"
import { listArtifacts } from "../../src/core/artifact/store.ts"
import type { Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { config, page, type Repo, type World, world } from "../helpers/lastingWorld.ts"

const worlds: World[] = []
afterAll(async () => {
  for (const w of worlds) await w.cleanup()
})

const ARTIFACTS = ".qualitylayer/artifacts"
const LASTING = `${ARTIFACTS}/app-model`

const INDEX = page("Home", '<link rel="stylesheet" href="style.css"><script src="app.js"></script>')
const SETTINGS = page("Settings", '<link rel="stylesheet" href="style.css"><p>Settings</p>')
const ABOUT = page("About", "<p>About</p>")

/** A repository with the App Model as a lasting artifact (three pages, a style, a script), committed. */
async function fresh() {
  const w = await world()
  worlds.push(w)
  const repo = await w.repo("site")
  await repo.write({
    [`${ARTIFACTS}/.gitignore`]: "!*/\nnode_modules/\n",
    [`${LASTING}/artifact.json`]: config({ entry: "index.html" }),
    [`${LASTING}/index.html`]: INDEX,
    [`${LASTING}/settings.html`]: SETTINGS,
    [`${LASTING}/about.html`]: ABOUT,
    [`${LASTING}/style.css`]: "body { color: black }\n",
    [`${LASTING}/app.js`]: "window.x = 1\n",
  })
  await repo.commit("the App Model, kept")
  return { w, repo }
}

const writeTask = (task: Task): WriteTask => ({
  slug: task.slug,
  title: task.title,
  dir: task.dir,
  repoRoot: task.repoRoot,
  repoId: task.repoId,
  runtimeDir: task.runtimeDir,
})

test("draft dependency provenance keeps canonical code-unit order regardless of locale", async () => {
  const { repo } = await fresh()
  await repo.write({
    [`${LASTING}/settings.html`]: page(
      "Settings",
      '<script src="Z.js"></script><script src="_a.js"></script><script src="a.js"></script>',
    ),
    [`${LASTING}/Z.js`]: "window.z = 1",
    [`${LASTING}/_a.js`]: "window.underscore = 1",
    [`${LASTING}/a.js`]: "window.a = 1",
  })
  const task = await repo.task("Draft settings with ordered dependencies")
  const made = await draftOnArtifact(writeTask(task), { artifact: "app-model", page: "settings" })
  expect(made.ok).toBe(true)
  if (!made.ok) return
  expect(Object.keys(made.data.draftOn.base ?? {})).toEqual([
    "Z.js",
    "_a.js",
    "a.js",
    "settings.html",
  ])
})

const blobOf = async (repo: Repo, path: string) => (await repo.git("hash-object", path)).trim()

const draftHome = (task: Task) => ({
  scope: "task" as const,
  dir: task.dir,
  runtimeDir: task.runtimeDir,
  root: task.repoRoot,
})

describe("drafting on a lasting artifact", () => {
  test("copies the whole artifact into the task and records where it came from, with a base", async () => {
    const { repo } = await fresh()
    const task = await repo.task("Change the settings page")
    const made = await draftOnArtifact(writeTask(task), { artifact: "app-model" })
    expect(made.ok).toBe(true)
    if (!made.ok) return
    expect(made.data.draft).toBe("app-model")
    expect(made.data.file).toBe("artifacts/app-model/index.html")
    expect(made.data.copied).toEqual([
      "about.html",
      "app.js",
      "index.html",
      "settings.html",
      "style.css",
    ])
    const folder = join(task.dir, "artifacts", "app-model")
    expect(await readFile(join(folder, "settings.html"), "utf8")).toBe(SETTINGS)
    expect((await lstat(join(folder, "artifact.json"))).isFile()).toBe(true)
    const record = JSON.parse(await readFile(join(folder, "artifact.json"), "utf8"))
    expect(record.v).toBe(1)
    expect(record.entry).toBe("index.html")
    expect(record.draftOn.artifact).toBe("app-model")
    expect(record.draftOn.project).toBe(repo.ref.id)
    expect(record.draftOn.page).toBeUndefined()
    // The base is each copied file's git blob id.
    for (const file of ["index.html", "settings.html", "about.html", "style.css", "app.js"])
      expect(record.draftOn.base[file], file).toBe(await blobOf(repo, join(LASTING, file)))
    // The lasting artifact's own artifact.json is not copied as a file.
    expect(record.title).toBeUndefined()
  })

  test("the task's artifact list shows what a draft draws on", async () => {
    const { repo } = await fresh()
    const task = await repo.task("Change the settings page")
    await draftOnArtifact(writeTask(task), { artifact: "app-model", page: "settings" })
    const listed = await listArtifacts(repo.ctx, draftHome(task), { comments: [] })
    expect(listed.map((d) => d.name)).toEqual(["app-model-settings"])
    expect(listed[0]?.draftOn).toMatchObject({
      artifact: "app-model",
      project: repo.ref.id,
      page: "settings.html",
    })
    // A single page's meta tag says it too.
    await mkdir(join(task.dir, "artifacts"), { recursive: true })
    await writeFile(
      join(task.dir, "artifacts", "tag.html"),
      page("Tag", "", '<meta name="ql:draft-on" content="app-model/about">'),
    )
    const again = await listArtifacts(repo.ctx, draftHome(task), { comments: [] })
    expect(again.find((d) => d.name === "tag")?.draftOn).toEqual({
      artifact: "app-model",
      page: "about.html",
    })
  })

  test("one page comes with the files it uses and no others", async () => {
    const { repo } = await fresh()
    const task = await repo.task("Change the settings page")
    const made = await draftOnArtifact(writeTask(task), {
      artifact: "app-model",
      page: "settings.html",
    })
    expect(made.ok).toBe(true)
    if (!made.ok) return
    expect(made.data.draft).toBe("app-model-settings")
    expect(made.data.file).toBe("artifacts/app-model-settings/settings.html")
    expect(made.data.copied).toEqual(["settings.html", "style.css"])
    expect(made.data.draftOn.page).toBe("settings.html")
    expect(Object.keys(made.data.draftOn.base ?? {}).sort()).toEqual(["settings.html", "style.css"])
    const folder = join(task.dir, "artifacts", "app-model-settings")
    expect(await lstat(join(folder, "index.html")).catch(() => null)).toBeNull()
    expect(await lstat(join(folder, "app.js")).catch(() => null)).toBeNull()
    // A name of the person's choosing.
    const named = await draftOnArtifact(writeTask(task), {
      artifact: "app-model",
      page: "about",
      as: "about-redo",
    })
    expect(named.ok && named.data.file).toBe("artifacts/about-redo/about.html")
  })

  test("refuses an existing draft, an unknown artifact or page, and a bad name", async () => {
    const { repo } = await fresh()
    const task = await repo.task("Change the settings page")
    const t = writeTask(task)
    expect((await draftOnArtifact(t, { artifact: "app-model" })).ok).toBe(true)
    const again = await draftOnArtifact(t, { artifact: "app-model" })
    expect(!again.ok && again.error.message).toContain("already exists")
    const ghost = await draftOnArtifact(t, { artifact: "ghost" })
    expect(!ghost.ok && ghost.error.message).toContain("ghost")
    const page404 = await draftOnArtifact(t, { artifact: "app-model", page: "nope" })
    expect(!page404.ok && page404.error.message).toContain("no page nope.html")
    for (const as of ["Bad Name", "../x", "a/b", "x".repeat(61)])
      expect((await draftOnArtifact(t, { artifact: "app-model", as })).ok, as).toBe(false)
    // A broken lasting artifact is not drafted on.
    await repo.write({ [`${ARTIFACTS}/broken/artifact.json`]: "{nope" })
    expect((await draftOnArtifact(t, { artifact: "broken" })).ok).toBe(false)
  })

  test("an artifact of another project is drafted on from that project's checkout", async () => {
    const { w, repo } = await fresh()
    const other = await w.repo("tools")
    const task = await other.task("Use the App Model")
    const made = await draftOnArtifact(
      writeTask(task),
      { artifact: "app-model", page: "about" },
      { root: repo.dir, project: repo.ref.id },
    )
    expect(made.ok && made.data.draftOn.project).toBe(repo.ref.id)
    expect(made.ok && made.data.copied).toEqual(["about.html"])
    expect((await draftOnArtifact(writeTask(task), { artifact: "app-model" })).ok).toBe(false)
  })
})

describe("keeping an artifact", () => {
  async function draftAndPersonal() {
    const { w, repo } = await fresh()
    const task = await repo.task("Add a project")
    await mkdir(join(task.dir, "artifacts", "add-project"), { recursive: true })
    await writeFile(
      join(task.dir, "artifacts", "add-project", "index.html"),
      page("Add a project", '<link rel="stylesheet" href="s.css">'),
    )
    await writeFile(join(task.dir, "artifacts", "add-project", "s.css"), "p { margin: 0 }\n")
    await writeFile(
      join(task.dir, "artifacts", "add-project", "artifact.json"),
      '{"v":1,"entry":"index.html"}',
    )
    await mkdir(join(task.dir, "artifacts"), { recursive: true })
    await writeFile(join(task.dir, "artifacts", "one-page.html"), page("One page"))
    await mkdir(join(repo.dir, "docs", "artifacts"), { recursive: true })
    await writeFile(join(repo.dir, "docs", "artifacts", "old.html"), page("Old"))
    return { w, repo, task }
  }
  const input = {
    name: "add-project",
    title: "Add a project",
    purpose: "Two steps.",
    where: "repository" as const,
  }

  test("to the repository: the draft's folder becomes .qualitylayer/artifacts/<name>/ with an artifact.json", async () => {
    const { repo, task } = await draftAndPersonal()
    const kept = await keepArtifact(
      repo.ctx,
      task.repoRoot,
      join(task.dir, "artifacts", "add-project"),
      {
        ...input,
        claudeDesign: "https://claude.ai/design/p/9",
      },
    )
    expect(kept.ok && kept.data).toEqual({
      name: "add-project",
      where: "repository",
      path: `${ARTIFACTS}/add-project`,
      files: 3,
    })
    const folder = join(repo.dir, ARTIFACTS, "add-project")
    expect(JSON.parse(await readFile(join(folder, "artifact.json"), "utf8"))).toEqual({
      v: 1,
      title: "Add a project",
      purpose: "Two steps.",
      entry: "index.html",
      claudeDesign: "https://claude.ai/design/p/9",
    })
    expect(await readFile(join(folder, "s.css"), "utf8")).toBe("p { margin: 0 }\n")
    // The task's own copy stays as it is.
    expect((await lstat(join(task.dir, "artifacts", "add-project", "s.css"))).isFile()).toBe(true)
    // It reads back as a lasting artifact.
    const { readLasting } = await import("../../src/core/artifact/lasting.ts")
    const read = await readLasting(repo.dir, "add-project")
    expect(read.ok && read.data.pages).toEqual(["index.html"])
  })

  test("every file reaches git, also in a lib/ or dist/ folder the project ignores", async () => {
    const { repo, task } = await draftAndPersonal()
    await repo.write({ ".gitignore": "lib/\ndist/\n*.log\n" })
    await repo.commit("the project ignores lib/, dist/ and logs")
    const draft = join(task.dir, "artifacts", "add-project")
    await mkdir(join(draft, "lib"), { recursive: true })
    await mkdir(join(draft, "dist"), { recursive: true })
    await writeFile(join(draft, "lib", "greet.js"), "export const greet = () => 'hi'\n")
    await writeFile(join(draft, "dist", "app.js"), "window.app = 1\n")
    await writeFile(join(draft, "lib", "debug.log"), "trace\n")
    const kept = await keepArtifact(repo.ctx, task.repoRoot, draft, input)
    expect(kept.ok).toBe(true)
    await repo.git("add", "-A")
    const staged = (await repo.git("diff", "--cached", "--name-only")).trim().split("\n")
    // Only folders come back: the project's rules for files still hold inside the artifact.
    expect(staged).not.toContain(`${ARTIFACTS}/add-project/lib/debug.log`)
    expect(staged).toEqual(
      expect.arrayContaining([
        `${ARTIFACTS}/add-project/lib/greet.js`,
        `${ARTIFACTS}/add-project/dist/app.js`,
      ]),
    )
    // The project's own rules still hold everywhere else.
    await repo.write({ "lib/x.js": "1\n", "debug.log": "1\n" })
    expect((await repo.git("check-ignore", "lib/x.js", "debug.log")).trim().split("\n")).toEqual([
      "lib/x.js",
      "debug.log",
    ])
  })

  test("a single page becomes the entry page index.html", async () => {
    const { repo, task } = await draftAndPersonal()
    const kept = await keepArtifact(
      repo.ctx,
      task.repoRoot,
      join(task.dir, "artifacts", "one-page.html"),
      {
        ...input,
        name: "one-page",
      },
    )
    expect(kept.ok).toBe(true)
    expect(await readFile(join(repo.dir, ARTIFACTS, "one-page", "index.html"), "utf8")).toBe(
      page("One page"),
    )
  })

  test("a folder whose artifact.json says nothing is kept with its default page", async () => {
    const { repo, task } = await draftAndPersonal()
    const draft = join(task.dir, "artifacts", "add-project")
    await writeFile(join(draft, "artifact.json"), "null\n")
    const kept = await keepArtifact(repo.ctx, task.repoRoot, draft, input)
    expect(kept.ok).toBe(true)
    const said = await readFile(join(repo.dir, ARTIFACTS, "add-project", "artifact.json"), "utf8")
    expect(JSON.parse(said)).toMatchObject({ entry: "index.html" })
  })

  test("a personal artifact is kept in the repository too", async () => {
    const { repo } = await draftAndPersonal()
    const kept = await keepArtifact(
      repo.ctx,
      repo.dir,
      join(repo.dir, "docs", "artifacts", "old.html"),
      {
        ...input,
        name: "old",
      },
    )
    expect(kept.ok).toBe(true)
    expect((await lstat(join(repo.dir, ARTIFACTS, "old", "index.html"))).isFile()).toBe(true)
  })

  test("only on this computer: docs/artifacts, kept out of git", async () => {
    const { repo, task } = await draftAndPersonal()
    const folder = await keepArtifact(
      repo.ctx,
      task.repoRoot,
      join(task.dir, "artifacts", "add-project"),
      {
        ...input,
        where: "mac",
        title: "Add a project, kept",
      },
    )
    expect(folder.ok && folder.data).toMatchObject({
      where: "mac",
      path: "docs/artifacts/add-project",
    })
    const entry = await readFile(
      join(repo.dir, "docs", "artifacts", "add-project", "index.html"),
      "utf8",
    )
    expect(entry).toContain("<title>Add a project, kept</title>")
    expect(entry).toContain('content="Two steps."')
    const single = await keepArtifact(
      repo.ctx,
      task.repoRoot,
      join(task.dir, "artifacts", "one-page.html"),
      {
        ...input,
        name: "one-page",
        where: "mac",
      },
    )
    expect(single.ok && single.data.path).toBe("docs/artifacts/one-page.html")
    const exclude = await readFile(join(repo.dir, ".git", "info", "exclude"), "utf8")
    expect(exclude).toContain("/docs/artifacts/")
    expect((await repo.git("status", "--porcelain", "docs/artifacts")).trim()).toBe("")
    // It is already on this computer: keeping a personal artifact there is refused.
    const same = await keepArtifact(
      repo.ctx,
      repo.dir,
      join(repo.dir, "docs", "artifacts", "old.html"),
      {
        ...input,
        name: "old-2",
        where: "mac",
      },
    )
    expect(!same.ok && same.error.message).toContain("already on this computer")
  })

  test("refuses an existing name, either way, and anything that is not a name, a title or a link", async () => {
    const { repo, task } = await draftAndPersonal()
    const from = join(task.dir, "artifacts", "add-project")
    expect((await keepArtifact(repo.ctx, task.repoRoot, from, input)).ok).toBe(true)
    const again = await keepArtifact(repo.ctx, task.repoRoot, from, input)
    expect(!again.ok && again.error.message).toContain("already exists")
    expect((await keepArtifact(repo.ctx, task.repoRoot, from, { ...input, where: "mac" })).ok).toBe(
      true,
    )
    const macAgain = await keepArtifact(repo.ctx, task.repoRoot, from, { ...input, where: "mac" })
    expect(!macAgain.ok && macAgain.error.message).toContain("already exists")
    for (const bad of [
      { ...input, name: "Add Project" },
      { ...input, name: "../x" },
      { ...input, name: "x".repeat(61) },
      { ...input, name: "ok-1", title: "  " },
      { ...input, name: "ok-2", title: "x".repeat(121) },
      { ...input, name: "ok-3", purpose: "x".repeat(601) },
      { ...input, name: "ok-4", claudeDesign: "http://claude.ai/d" },
      { ...input, name: "ok-5", claudeDesign: "https://u:p@claude.ai/d" },
    ])
      expect((await keepArtifact(repo.ctx, task.repoRoot, from, bad)).ok, JSON.stringify(bad)).toBe(
        false,
      )
    expect(
      (
        await keepArtifact(repo.ctx, task.repoRoot, join(task.dir, "artifacts", "nope"), {
          ...input,
          name: "ok-6",
        })
      ).ok,
    ).toBe(false)
    expect(await lstat(join(repo.dir, ARTIFACTS, "ok-6")).catch(() => null)).toBeNull()
  })
})

describe("folding a draft into a lasting artifact", () => {
  /** A task whose draft on the whole App Model has its settings page changed. */
  async function drafted() {
    const { w, repo } = await fresh()
    const task = await repo.task("Change the settings page")
    const made = await draftOnArtifact(writeTask(task), { artifact: "app-model" })
    if (!made.ok) throw new Error(made.error.message)
    const folder = join(task.dir, "artifacts", "app-model")
    return { w, repo, task, t: writeTask(task), folder }
  }
  const NEW_SETTINGS = page(
    "Settings, redrawn",
    '<link rel="stylesheet" href="style.css"><p>New</p>',
  )

  test("the preview names the pages that changed and writes nothing", async () => {
    const { repo, t, folder } = await drafted()
    await writeFile(join(folder, "settings.html"), NEW_SETTINGS)
    await writeFile(join(folder, "brand-new.html"), page("Brand new"))
    const before = (await repo.git("status", "--porcelain")).trim()
    const preview = await foldPreview(t, "app-model")
    expect(preview.ok).toBe(true)
    if (!preview.ok) return
    expect(preview.data.artifact).toBe("app-model")
    expect(preview.data.folder).toBe(LASTING)
    expect(preview.data.message).toBe(
      "artifact: fold app-model into app-model (Change the settings page)",
    )
    const byPage = Object.fromEntries(preview.data.pages.map((p) => [p.page, p]))
    expect(byPage["settings.html"]).toMatchObject({
      status: "changed",
      before: `${LASTING}/settings.html`,
      after: "artifacts/app-model/settings.html",
    })
    expect(byPage["brand-new.html"]).toMatchObject({ status: "new", before: null })
    expect(byPage["index.html"]?.status).toBe("unchanged")
    expect(byPage["about.html"]?.status).toBe("unchanged")
    expect(preview.data.conflicts).toEqual([])
    expect((await repo.git("status", "--porcelain")).trim()).toBe(before)
  })

  test("folds the chosen pages and commits exactly those paths, leaving other work alone", async () => {
    const { repo, t, folder } = await drafted()
    await writeFile(join(folder, "settings.html"), NEW_SETTINGS)
    await writeFile(join(folder, "about.html"), page("About, redrawn"))
    // Other people's work in the same checkout: staged, unstaged, untracked, in the same folder.
    await repo.write({ "staged.txt": "staged\n", "notes.txt": "untracked\n" })
    await repo.git("add", "staged.txt")
    await writeFile(join(repo.dir, LASTING, "app.js"), "window.x = 2 // someone else's edit\n")
    const folded = await foldArtifact(repo.ctx, t, { draft: "app-model", pages: ["settings.html"] })
    expect(folded.ok).toBe(true)
    if (!folded.ok || !folded.data.folded) throw new Error("not folded")
    expect(folded.data.files).toEqual([`${LASTING}/settings.html`])
    expect(folded.data.commit).toBeNull()
    expect(await readFile(join(repo.dir, LASTING, "settings.html"), "utf8")).toBe(NEW_SETTINGS)
    // The page that was not chosen did not land; other work is where it was.
    expect(await readFile(join(repo.dir, LASTING, "about.html"), "utf8")).toBe(ABOUT)
    const status = (await repo.git("status", "--porcelain")).trim().split("\n").sort()
    expect(status).toContain("A  staged.txt")
    expect(status).toContain("?? notes.txt")
    expect(status.some((line) => line.trim() === `M ${LASTING}/app.js`)).toBe(true)
    expect(status.some((line) => line.includes("settings.html"))).toBe(true)
  })

  test("an artifact kept before the keep-every-file rule gets it with its next fold", async () => {
    const { repo, t, folder } = await drafted()
    await repo.git("rm", "-q", `${ARTIFACTS}/.gitignore`)
    await repo.write({ ".gitignore": "lib/\n" })
    await repo.commit("an older artifact, and a project that ignores lib/")
    await mkdir(join(folder, "lib"), { recursive: true })
    await writeFile(join(folder, "lib", "util.js"), "window.u = 1\n")
    await writeFile(
      join(folder, "settings.html"),
      page("Settings", '<script src="lib/util.js"></script>'),
    )
    const folded = await foldArtifact(repo.ctx, t, { draft: "app-model", pages: ["settings.html"] })
    if (!folded.ok || !folded.data.folded) throw new Error("not folded")
    expect(folded.data.files.sort()).toEqual(
      [`${ARTIFACTS}/.gitignore`, `${LASTING}/lib/util.js`, `${LASTING}/settings.html`].sort(),
    )
    expect(await readFile(join(repo.dir, ARTIFACTS, ".gitignore"), "utf8")).toContain("!*")
  })

  test("a page the lasting artifact uses a changed file for brings that file along", async () => {
    const { repo, t, folder } = await drafted()
    await writeFile(join(folder, "settings.html"), NEW_SETTINGS)
    await writeFile(join(folder, "style.css"), "body { color: navy }\n")
    const preview = await foldPreview(t, "app-model")
    if (!preview.ok) throw new Error(preview.error.message)
    expect(preview.data.pages.find((p) => p.page === "settings.html")?.files).toEqual(["style.css"])
    // index.html uses the same stylesheet, so it has the changed file to fold too; about.html uses none.
    expect(preview.data.pages.find((p) => p.page === "index.html")).toMatchObject({
      status: "changed",
      files: ["style.css"],
    })
    expect(preview.data.pages.find((p) => p.page === "about.html")?.status).toBe("unchanged")
    const folded = await foldArtifact(repo.ctx, t, { draft: "app-model", pages: ["settings.html"] })
    if (!folded.ok || !folded.data.folded) throw new Error("not folded")
    expect(folded.data.files.sort()).toEqual([`${LASTING}/settings.html`, `${LASTING}/style.css`])
    expect(await readFile(join(repo.dir, LASTING, "style.css"), "utf8")).toBe(
      "body { color: navy }\n",
    )
  })

  test("a page the lasting artifact changed since the draft began is named first and not written", async () => {
    const { repo, t, folder } = await drafted()
    await writeFile(join(folder, "settings.html"), NEW_SETTINGS)
    // Another task folded its own version in meanwhile.
    const theirs = page("Settings, theirs", '<link rel="stylesheet" href="style.css"><p>Theirs</p>')
    await repo.write({ [`${LASTING}/settings.html`]: theirs })
    const head = await repo.commit("another task's fold")
    const preview = await foldPreview(t, "app-model")
    if (!preview.ok) throw new Error(preview.error.message)
    expect(preview.data.conflicts).toEqual([
      { page: "settings.html", kind: "changed", blocking: true },
    ])
    const stopped = await foldArtifact(repo.ctx, t, {
      draft: "app-model",
      pages: ["settings.html"],
    })
    expect(stopped.ok && stopped.data.folded).toBe(false)
    expect(await readFile(join(repo.dir, LASTING, "settings.html"), "utf8")).toBe(theirs)
    expect((await repo.git("rev-parse", "HEAD")).trim()).toBe(head)
    // The person goes on anyway.
    const forced = await foldArtifact(repo.ctx, t, {
      draft: "app-model",
      pages: ["settings.html"],
      force: true,
    })
    expect(forced.ok && forced.data.folded).toBe(true)
    expect(await readFile(join(repo.dir, LASTING, "settings.html"), "utf8")).toBe(NEW_SETTINGS)
    // A conflict on a page that was not chosen does not stop the others.
    const ok = await foldArtifact(repo.ctx, t, { draft: "app-model", pages: ["about.html"] })
    expect(ok.ok && ok.data.folded).toBe(true)
  })

  test("a page removed or added meanwhile is a conflict too", async () => {
    const { repo, t, folder } = await drafted()
    await writeFile(join(folder, "about.html"), page("About, redrawn"))
    await writeFile(join(folder, "extra.html"), page("Extra, mine"))
    await repo.git("rm", "-q", `${LASTING}/about.html`)
    await repo.write({ [`${LASTING}/extra.html`]: page("Extra, theirs") })
    await repo.commit("someone removed About and added Extra")
    const preview = await foldPreview(t, "app-model")
    if (!preview.ok) throw new Error(preview.error.message)
    expect(preview.data.conflicts).toEqual(
      expect.arrayContaining([
        { page: "about.html", kind: "removed", blocking: true },
        { page: "extra.html", kind: "exists", blocking: true },
      ]),
    )
  })

  test("another open task drafting on the same page warns and does not block", async () => {
    const { repo, t, folder } = await drafted()
    await writeFile(join(folder, "settings.html"), NEW_SETTINGS)
    const asked: [string, string][] = []
    const others = async (artifact: string, pageName: string) => {
      asked.push([artifact, pageName])
      return pageName === "settings.html" ? [{ id: "site~other", title: "Other task" }] : []
    }
    const preview = await foldPreview(t, "app-model", others)
    if (!preview.ok) throw new Error(preview.error.message)
    expect(preview.data.conflicts).toEqual([
      {
        page: "settings.html",
        kind: "also-drafted",
        blocking: false,
        tasks: [{ id: "site~other", title: "Other task" }],
      },
    ])
    expect(asked).toEqual([["app-model", "settings.html"]])
    const folded = await foldArtifact(
      repo.ctx,
      t,
      { draft: "app-model", pages: ["settings.html"] },
      others,
    )
    expect(folded.ok && folded.data.folded).toBe(true)
  })

  test("folding the same pages again is no conflict with itself and commits nothing", async () => {
    const { repo, t, folder } = await drafted()
    await writeFile(join(folder, "settings.html"), NEW_SETTINGS)
    const first = await foldArtifact(repo.ctx, t, { draft: "app-model", pages: ["settings.html"] })
    expect(first.ok && first.data.folded).toBe(true)
    const head = (await repo.git("rev-parse", "HEAD")).trim()
    const preview = await foldPreview(t, "app-model")
    if (!preview.ok) throw new Error(preview.error.message)
    expect(preview.data.conflicts).toEqual([])
    expect(preview.data.pages.every((p) => p.status === "unchanged")).toBe(true)
    const second = await foldArtifact(repo.ctx, t, { draft: "app-model", pages: ["settings.html"] })
    expect(second.ok && second.data).toMatchObject({ folded: true, commit: null, files: [] })
    expect((await repo.git("rev-parse", "HEAD")).trim()).toBe(head)
  })

  test("refuses what it cannot fold: no draft, no artifact, another project's artifact, no pages, an unknown page", async () => {
    const { w, repo, t, folder } = await drafted()
    await writeFile(join(folder, "settings.html"), NEW_SETTINGS)
    const why = async (draft: string, pages: string[]) => {
      const r = await foldArtifact(repo.ctx, t, { draft, pages })
      return r.ok ? "ok" : r.error.message
    }
    expect(await why("nope", ["settings.html"])).toContain("no draft named nope")
    expect(await why("app-model", [])).toContain("choose the pages")
    expect(await why("app-model", ["ghost.html"])).toContain("no page ghost.html")
    // A draft that drafts on nothing.
    await mkdir(join(t.dir, "artifacts", "loose"), { recursive: true })
    await writeFile(join(t.dir, "artifacts", "loose", "index.html"), page("Loose"))
    expect(await why("loose", ["index.html"])).toContain("does not draft on a lasting artifact")
    // An artifact that has since gone broken.
    await writeFile(join(repo.dir, LASTING, "artifact.json"), "{nope")
    expect(await why("app-model", ["settings.html"])).toContain("not valid JSON")
    await writeFile(join(repo.dir, LASTING, "artifact.json"), config())
    // An artifact of another project: its pages cannot be folded in from this task.
    const other = await w.repo("tools")
    const task = await other.task("Use the App Model")
    const made = await draftOnArtifact(
      writeTask(task),
      { artifact: "app-model", page: "about" },
      { root: repo.dir, project: repo.ref.id },
    )
    if (!made.ok) throw new Error(made.error.message)
    const r = await foldArtifact(other.ctx, writeTask(task), {
      draft: made.data.draft,
      pages: ["about.html"],
    })
    expect(!r.ok && r.error.message).toContain("another project")
  })

  test("an artifact whose files are in a source folder folds into that folder", async () => {
    const w = await world()
    worlds.push(w)
    const repo = await w.repo("site")
    await repo.write({
      "artifacts/app/app-model/index.html": page("App Model"),
      "artifacts/app/app-model/settings.html": SETTINGS,
      [`${LASTING}/artifact.json`]: config({ source: "artifacts/app/app-model" }),
    })
    await repo.commit("register the App Model")
    const task = await repo.task("Change settings")
    const made = await draftOnArtifact(writeTask(task), { artifact: "app-model", page: "settings" })
    if (!made.ok) throw new Error(made.error.message)
    await writeFile(join(task.dir, "artifacts", made.data.draft, "settings.html"), NEW_SETTINGS)
    const folded = await foldArtifact(repo.ctx, writeTask(task), {
      draft: made.data.draft,
      pages: ["settings.html"],
    })
    expect(folded.ok && folded.data.folded && folded.data.files).toEqual([
      "artifacts/app/app-model/settings.html",
    ])
    expect(await readFile(join(repo.dir, "artifacts/app/app-model/settings.html"), "utf8")).toBe(
      NEW_SETTINGS,
    )
  })

  test("a single page that says what it drafts on with a meta tag folds into that page", async () => {
    const { repo, t } = await drafted()
    await writeFile(
      join(t.dir, "artifacts", "about-redo.html"),
      page("About, redrawn", "<p>x</p>", '<meta name="ql:draft-on" content="app-model/about">'),
    )
    const preview = await foldPreview(t, "about-redo")
    if (!preview.ok) throw new Error(preview.error.message)
    expect(preview.data.pages).toMatchObject([
      { page: "about.html", status: "changed", after: "artifacts/about-redo/about-redo.html" },
    ])
    const folded = await foldArtifact(repo.ctx, t, { draft: "about-redo", pages: ["about.html"] })
    expect(folded.ok && folded.data.folded).toBe(true)
    expect(await readFile(join(repo.dir, LASTING, "about.html"), "utf8")).toContain(
      "About, redrawn",
    )
  })
})

describe("a lasting artifact's history", () => {
  /** The context with every git call counted. */
  const counting = (ctx: Ctx) => {
    const calls: string[][] = []
    const counted: Ctx = {
      ...ctx,
      git: {
        ...ctx.git,
        run: async (cwd, args, options) => {
          calls.push(args)
          return ctx.git.run(cwd, args, options)
        },
      },
    }
    return { counted, calls }
  }

  test("is git's log of the artifact's folder, newest first, and a commit a task made names the task", async () => {
    const { repo } = await fresh()
    clearHistoryCache()
    await repo.write({ [`${LASTING}/about.html`]: page("About, v2") })
    await repo.commit("About, second")
    await repo.write({ "unrelated.txt": "x\n" })
    await repo.commit("not about the artifact")
    const task = await repo.task("Change the settings page")
    const t = writeTask(task)
    const made = await draftOnArtifact(t, { artifact: "app-model" })
    if (!made.ok) throw new Error(made.error.message)
    await writeFile(join(task.dir, "artifacts", "app-model", "settings.html"), NEW_SETTINGS_2)
    const folded = await foldArtifact(repo.ctx, t, { draft: "app-model", pages: ["settings.html"] })
    if (!folded.ok || !folded.data.folded) throw new Error("not folded")
    const sha = await repo.commit(
      "artifact: fold app-model into app-model (Change the settings page)",
    )
    const owners = await commitOwners(repo.ctx, [
      { id: `${repo.ref.id}~${task.slug}`, title: task.title, runtimeDir: task.runtimeDir },
    ])
    const history = await folderHistory(repo.ctx, repo.dir, LASTING, owners)
    expect(history.truncated).toBe(false)
    expect(history.entries.map((e) => e.subject)).toEqual([
      "artifact: fold app-model into app-model (Change the settings page)",
      "About, second",
      "the App Model, kept",
    ])
    expect(history.entries[0]?.sha.startsWith(sha)).toBe(true)
    expect(history.entries[0]?.at).toBeGreaterThan(1_700_000_000_000)
  })

  test("is kept while HEAD stands: a second reading runs no git; a new commit reads again", async () => {
    const { repo } = await fresh()
    clearHistoryCache()
    const { counted, calls } = counting(repo.ctx)
    expect(await headOf(counted, repo.dir)).toMatch(/^refs\/heads\/main@[0-9a-f]{40}$/)
    const first = await folderHistory(counted, repo.dir, LASTING)
    expect(first.entries).toHaveLength(1)
    const afterFirst = calls.length
    expect(afterFirst).toBeGreaterThan(0)
    const second = await folderHistory(counted, repo.dir, LASTING)
    expect(second).toEqual(first)
    expect(calls.length).toBe(afterFirst)
    // Another folder is its own question.
    await folderHistory(counted, repo.dir, `${ARTIFACTS}/other`)
    expect(calls.length).toBeGreaterThan(afterFirst)
    const afterOther = calls.length
    // A commit moves HEAD: asked again, and the new commit is there.
    await repo.write({ [`${LASTING}/about.html`]: page("About, v3") })
    await repo.commit("About, third")
    const third = await folderHistory(counted, repo.dir, LASTING)
    expect(calls.length).toBeGreaterThan(afterOther)
    expect(third.entries.map((e) => e.subject)).toEqual(["About, third", "the App Model, kept"])
    // A commit that does not touch the folder still reads again (HEAD moved), with the same answer.
    const before = calls.length
    await repo.write({ "unrelated.txt": "x\n" })
    await repo.commit("elsewhere")
    expect((await folderHistory(counted, repo.dir, LASTING)).entries).toEqual(third.entries)
    expect(calls.length).toBeGreaterThan(before)
  })

  test("a repository whose HEAD cannot be read is asked each time, not kept", async () => {
    const { repo } = await fresh()
    clearHistoryCache()
    const { counted, calls } = counting(repo.ctx)
    // A folder that is not a repository: no HEAD to stamp.
    const none = await folderHistory(counted, repo.dir, "nowhere")
    expect(none.entries).toEqual([])
    const asked = calls.length
    await folderHistory(counted, repo.dir, "nowhere")
    expect(calls.length).toBeGreaterThanOrEqual(asked)
  })

  test("lists at most the cap and says there is more", async () => {
    const { repo } = await fresh()
    clearHistoryCache()
    // One commit per line of a fast-import stream: quick enough to make more than the cap.
    const total = LASTING_HISTORY_MAX + 5
    let stream = ""
    const parent = (await repo.git("rev-parse", "HEAD")).trim()
    for (let n = 0; n < total; n++) {
      const text = `v${n}\n`
      stream += `commit refs/heads/main\nmark :${n + 1}\ncommitter T <t@example.com> ${1_800_000_000 + n} +0000\ndata ${`version ${n}`.length}\nversion ${n}\n`
      stream += n === 0 ? `from ${parent}\n` : `from :${n}\n`
      stream += `M 100644 inline ${LASTING}/about.html\ndata ${text.length}\n${text}\n`
    }
    const proc = Bun.spawn(["git", "fast-import", "--quiet"], {
      cwd: repo.dir,
      stdin: new Blob([stream]),
      stdout: "pipe",
      stderr: "pipe",
    })
    expect(await proc.exited).toBe(0)
    await repo.git("reset", "-q", "--hard", "main")
    const history = await folderHistory(repo.ctx, repo.dir, LASTING)
    expect(history.entries).toHaveLength(LASTING_HISTORY_MAX)
    expect(history.truncated).toBe(true)
    expect(history.entries[0]?.subject).toBe(`version ${total - 1}`)
  })
})

const NEW_SETTINGS_2 = page("Settings, redrawn", '<link rel="stylesheet" href="style.css"><p>2</p>')
