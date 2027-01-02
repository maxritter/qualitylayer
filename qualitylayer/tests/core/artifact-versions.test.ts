// What the person was shown stays: one version each, whatever else is written, renamed or joined.
import { afterAll, expect, test } from "bun:test"
import { mkdir, rename, rm, symlink } from "node:fs/promises"
import { dirname, join } from "node:path"
import { newCmd } from "../../src/cli/commands/artifact-new.ts"
import { locateArtifact, type Where } from "../../src/cli/commands/artifact-shared.ts"
import { keepShown } from "../../src/cli/commands/artifact-versions.ts"
import { workspaceCmd } from "../../src/cli/commands/artifact-workspace.ts"
import { applyPageEdit, readPageEdit } from "../../src/core/artifact/page-edit.ts"
import { revisionPage } from "../../src/core/artifact/revision-page.ts"
import { listArtifacts } from "../../src/core/artifact/store.ts"
import { changeWords, pairSections } from "../../src/core/artifact/version-changes.ts"
import { artifactVersions, findVersion } from "../../src/core/artifact/versions.ts"
import { readIndex } from "../../src/core/artifact/versions-store.ts"
import { readArtifactSource } from "../../src/core/artifact/workspace.ts"
import {
  historyDir,
  keepChangedRevisions,
  rememberRevision,
} from "../../src/core/artifact/workspace-history.ts"
import type { Ctx, Fs, Result } from "../../src/ctx.ts"
import { page } from "../helpers/shareWorld.ts"
import { cleanWorlds, unwrap, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

async function place() {
  const made = await world()
  const { repo } = made
  let { ctx } = made
  const at: Where = { repo, task: null }
  const home = { scope: "project" as const, root: repo.root, repoId: repo.id }
  const project = { project: true } as const
  const file = (name: string) =>
    name.includes("/") ? `docs/artifacts/${name}` : `docs/artifacts/${name}.html`
  const path = (name: string) => join(repo.root, file(name))
  const write = async (name: string, title: string) => {
    await mkdir(dirname(path(name)), { recursive: true })
    await Bun.write(path(name), page(title, title))
  }
  const source = async (name: string) => unwrap(await readArtifactSource(ctx, home, file(name)))
  const run = (sub: string, name: string, flags = {}, rest: string[] = []) =>
    workspaceCmd(ctx, at, { sub, name, rest, flags: { ...project, ...flags } })
  return {
    ...{ home, file, path, write, run, real: made.ctx },
    get ctx() {
      return ctx
    },
    /** The file system as another session or a broken disk would have it, for as long as `work` takes. */
    async through<T>(change: (fs: Fs) => Partial<Fs>, work: () => Promise<T>): Promise<T> {
      ctx = { ...made.ctx, fs: { ...made.ctx.fs, ...change(made.ctx.fs) } } as Ctx
      try {
        return await work()
      } finally {
        ctx = made.ctx
      }
    },
    create: (name: string, flags = {}) => newCmd(ctx, at, name, { ...project, ...flags }),
    /** What `artifact show` does before it looks at the picture. */
    show: async (name: string, title?: string, changed?: string) => {
      if (title) await write(name, title)
      const entry = unwrap(await locateArtifact(ctx, at, name, true)).entry
      const kept = unwrap(await keepShown(ctx, home, entry, { changed, lasting: false }))
      return kept.version
    },
    command: async (sub: string, name: string, flags = {}, rest: string[] = []) =>
      unwrap(await run(sub, name, flags, rest)) as Record<string, unknown>,
    rename: async (name: string, to: string, flags = {}) => {
      const from = "page" in flags ? `${name}/${flags.page}` : name
      return unwrap(
        await run("rename", name, { to, "if-match": (await source(from)).revision, ...flags }),
      )
    },
    /** `v1 First: its note`, the oldest first. */
    versions: async (name: string) =>
      (await artifactVersions(ctx, home, file(name)))
        .reverse()
        .map(({ version, title, note }) => `v${version} ${title}${note ? `: ${note}` : ""}`),
    text: async (name: string) => (await source(name)).html,
    /** Where the versions of a page lie. */
    folder: async (name: string) =>
      join(
        dirname(historyDir(ctx, home)),
        "versions",
        (await readIndex(ctx, home)).files[file(name)] ?? "none",
      ),
  }
}

const problem = <T>(result: Result<T>) => (result.ok ? "" : result.error.message)

test("each round that was shown is one version, whatever its name was used for before", async () => {
  const at = await place()
  const { ctx, home, file } = at
  unwrap(await at.create("plan"))
  await at.show("plan")
  expect(await at.versions("plan")).toEqual([])
  await at.show("plan", "First", "Two ways to pay")
  // Shown again as it is, and saved in between without being shown: still one.
  await at.show("plan")
  await at.write("plan", "Between")
  await keepChangedRevisions(ctx, home, [file("plan")], true)
  await at.show("plan", "Second")
  const both = ["v1 First: Two ways to pay", "v2 Second"]
  expect(await at.versions("plan")).toEqual(both)
  // Another artifact is busier than the shared store for Undo holds.
  for (let n = 0; n < 65; n++)
    await rememberRevision({ ctx, home, file: file("other"), html: `${n}`, action: "saved" })
  await at.rename("plan", "checkout")
  expect(await at.versions("checkout")).toEqual(both)
  await at.show("plan", "Reused")
  expect(await at.versions("plan")).toEqual(["v1 Reused"])
  // Deleted, its name is free: another artifact begins at 1, and the deleted one comes back whole.
  await at.command("delete", "checkout")
  await at.show("checkout", "Another")
  expect(await at.versions("checkout")).toEqual(["v1 Another"])
  expect(problem(await at.run("restore", "checkout"))).toContain("already exists")
  await at.rename("checkout", "another")
  await at.command("restore", "checkout")
  expect(await at.versions("checkout")).toEqual(both)
  expect(await at.versions("another")).toEqual(["v1 Another"])
  expect((await findVersion(ctx, home, file("checkout"), "v1"))?.html).toContain("First")
  // A version that is missing, linked or unreadable stops what would add to it; the list shows the rest.
  const first = join(await at.folder("checkout"), "0001.json")
  await rename(first, `${first}.kept`)
  await symlink(`${first}.kept`, first)
  expect(await at.versions("checkout")).toEqual(["v2 Second"])
  await at.write("checkout", "Third")
  expect(problem(await at.run("restore", "checkout", { revision: "v2" }))).toContain(
    "cannot be read",
  )
  expect(await at.text("checkout")).toContain("Third")
  await rm(first)
  await rename(`${first}.kept`, first)
  await at.show("checkout")
  expect(await at.versions("checkout")).toEqual([...both, "v3 Third"])
})

test("using an old version writes over nothing unkept, and its undo over nothing newer", async () => {
  const at = await place()
  await at.show("plan", "First")
  await at.show("plan", "Second")
  await at.write("plan", "Never shown")
  await at.command("restore", "plan", { revision: "v1" })
  const made = ["v1 First", "v2 Second", "v3 Never shown", "v4 Never shown: Version 1 again"]
  expect(await at.versions("plan")).toEqual(made)
  expect(await at.text("plan")).toContain("<h1>First</h1>")
  // Written meanwhile, without being shown: Undo changes neither the page nor its versions.
  const used = await at.text("plan")
  await at.write("plan", "Newer")
  expect(problem(await at.run("restore", "plan", { undo: true }))).toContain("Nothing was undone")
  expect(await at.text("plan")).toContain("Newer")
  await Bun.write(at.path("plan"), used)
  await at.rename("plan", "checkout")
  await at.command("restore", "checkout", { undo: true })
  expect(await at.text("checkout")).toContain("Never shown")
  expect(await at.versions("checkout")).toEqual(made.slice(0, 3))
  expect(problem(await at.run("restore", "checkout", { undo: true }))).toContain("no version")
  // Another title since then is a change too.
  await at.command("restore", "checkout", { revision: "v1" })
  await at.show("checkout", undefined, "Renamed")
  expect(problem(await at.run("restore", "checkout", { undo: true }))).toContain("no version")
})

test("a round under a new name joins the one it follows, and can be parted again", async () => {
  const at = await place()
  const { ctx, home, file } = at
  await at.show("one", "First")
  await at.show("one", "First, better")
  unwrap(await at.create("two", { after: "one" }))
  // The one it follows gets another name, and its old name another page.
  await at.rename("one", "first")
  await at.show("one", "Unrelated")
  const shown = await at.show("two", "Second")
  expect(shown).toEqual({ version: 3, earlier: [file("first")] })
  await at.show("two", "Third")
  const all = ["v1 First", "v2 First, better", "v3 Second", "v4 Third"]
  expect(await at.versions("two")).toEqual(all)
  const listed = await listArtifacts(ctx, home, { comments: [] })
  const facts = listed.map(({ file: name, version, was }) => ({ name, version, was }))
  expect(facts).toContainEqual({ name: file("two"), version: 4, was: [file("first")] })
  expect(facts).toContainEqual({ name: file("one"), version: 1, was: undefined })
  // Renamed, and its old name used again: the undo finds its own.
  await at.rename("two", "three")
  await at.show("two", "Stranger")
  // Something else has the older one's name: nothing is undone until it makes room.
  await at.show("first", "In the way")
  expect(problem(await at.run("join", "three", { undo: true }))).toContain("already exists")
  expect(await at.versions("three")).toEqual(all)
  await at.rename("first", "aside")
  await at.command("join", "three", { undo: true })
  expect(await at.versions("first")).toEqual(["v1 First", "v2 First, better"])
  expect(await at.versions("three")).toEqual(["v1 Second", "v2 Third"])
  expect(await at.versions("two")).toEqual(["v1 Stranger"])
  expect(await at.text("first")).toContain("First, better")
  await at.command("join", "three", {}, ["first"])
  expect(await at.versions("three")).toEqual(all)
})

test("a join that fails at any write loses nothing, and the next try completes it", async () => {
  const at = await place()
  const all = ["v1 C", "v2 C2", "v3 D", "v4 E"]
  await at.show("c", "C")
  await at.show("c", "C2")
  await at.show("d", "D")
  await at.show("e", "E")
  const whole = async () => {
    const joined = await at.versions("e")
    if (joined.length > 1) return joined
    return [...(await at.versions("c")), ...(await at.versions("d")), ...joined]
  }
  const apart = ["v1 C", "v2 C2", "v1 D", "v1 E"]
  // A read that fails stops it before the first write.
  const unread = await at.through(
    (fs) => ({
      readFile: (path) =>
        path.endsWith("0001.json") ? Promise.reject(new Error("EIO")) : fs.readFile(path),
    }),
    () => at.run("join", "e", {}, ["c", "d"]),
  )
  expect(problem(unread)).toContain("EIO")
  expect(await whole()).toEqual(apart)
  // `stops`: from the nth write on, every one fails, as for a session that was killed there.
  const attempt = async (sub: string[], flags: object, stops: number, forGood: boolean) => {
    let writes = 0
    const done = await at.through(
      (fs) => ({
        atomicWrite: (...args) => {
          writes += 1
          const fails = forGood ? writes >= stops : writes === stops
          return fails ? Promise.reject(new Error("The disk is full.")) : fs.atomicWrite(...args)
        },
      }),
      () => at.run("join", "e", flags, sub),
    )
    return { done, reached: writes >= stops }
  }
  for (const forGood of [false, true])
    for (let stops = 1, reached = true; reached; stops++) {
      const first = await attempt(["c", "d"], {}, stops, forGood)
      reached = first.reached
      if (reached) expect(problem(first.done)).toContain("The disk is full.")
      expect([apart, all]).toContainEqual(await whole())
      // Whatever is still beside it joins; then it is taken back, which fails at the same write once.
      const left = []
      for (const name of ["c", "d"]) if (await Bun.file(at.path(name)).exists()) left.push(name)
      if (left.length > 0) await at.command("join", "e", {}, left)
      expect(await at.versions("e")).toEqual(all)
      await attempt([], { undo: true }, stops, forGood)
      for (let more = 0; more < 2; more++) await at.run("join", "e", { undo: true })
      expect(await whole()).toEqual(apart)
      for (const [name, text] of Object.entries({ c: "C2", d: "D", e: "E" }))
        expect(await at.text(name)).toContain(text)
    }
}, 60_000)

test("a show waits for the join, or its undo, that another session is in", async () => {
  const at = await place()
  await at.show("a", "A1")
  await at.show("a", "A2")
  await at.show("b", "B")
  await at.command("join", "b", {}, ["a"])
  let shown: Promise<unknown> | undefined
  const other = async () => {
    await at.write("a", "A3")
    await at.show("a")
  }
  await at.through(
    (fs) => ({
      // The older page is back; the link to its history still stands.
      atomicWrite: async (...args) => {
        if (!shown && (await fs.exists(at.path("a")))) {
          shown = other()
          await Bun.sleep(100)
        }
        return fs.atomicWrite(...args)
      },
    }),
    () => at.command("join", "b", { undo: true }),
  )
  await shown
  expect(await at.versions("a")).toEqual(["v1 A1", "v2 A2", "v3 A3"])
  expect(await at.versions("b")).toEqual(["v1 B"])
})

test("a folder's version keeps its styles: drawn, edited, used again, joined and renamed", async () => {
  const at = await place()
  const { ctx, home, file } = at
  const main = file("site/index.html")
  const css = (colour: string) => Bun.write(at.path("site/look.css"), `h1{color:${colour}}`)
  const drawn = async (version: string) =>
    /color:(\w+)/.exec(unwrap(await revisionPage(ctx, home, main, version)).html)?.[1]
  const html = (words: string) =>
    page(words, "Site").replace("</head>", '<link rel="stylesheet" href="look.css"></head>')
  await at.write("site/index.html", "Site")
  await Bun.write(join(home.root, main), html("Same"))
  await css("red")
  await at.show("site")
  const editing = { ctx, home, file: main }
  const { units } = unwrap(await readPageEdit(editing))
  const heading = units[0] as (typeof units)[number]
  const op = { kind: "text", unit: heading.id, was: heading.text, runs: ["Edited"] }
  unwrap(await applyPageEdit(editing, { ...op, session: "one" }))
  await css("blue")
  await at.show("site")
  expect([await drawn("v1"), await drawn("v2"), await drawn("v3")]).toEqual(["red", "red", "blue"])
  const compared = await at.command("compare", "site", { from: "v2", to: "v3" })
  expect(compared.message).toBe("Only styles or scripts differ.")
  await at.command("restore", "site", {
    revision: "v2",
    page: "index.html",
    "if-match": unwrap(await readArtifactSource(ctx, home, main)).revision,
  })
  expect(await drawn("v4")).toBe("red")
  expect(await Bun.file(join(home.root, main)).text()).toContain("color:red")
  expect(await at.versions("site/index.html")).toContain("v4 Site: Version 2 again")
  await at.command("restore", "site", { undo: true, page: "index.html" })
  expect(await Bun.file(join(home.root, main)).text()).toContain('href="look.css"')
  // A kept page that is a link, or not what was kept, is never shown as that version.
  const kept = join(await at.folder("site/index.html"), "0001.page.html")
  await rename(kept, `${kept}.kept`)
  await Bun.write(kept, await Bun.file(kept.replace("0001", "0003")).text())
  expect(problem(await revisionPage(ctx, home, main, "v1"))).toContain("not what was kept")
  await rm(kept)
  await rename(`${kept}.kept`, kept)
  // Changed while it is joined: it stays, with the change.
  await at.show("later", "Later")
  const race = await at.through(
    (fs) => ({
      atomicWrite: async (path, text, options) => {
        if (path.endsWith("draft.json") || text.includes('"links"')) await css("purple")
        return fs.atomicWrite(path, text, options)
      },
    }),
    () => at.run("join", "later", {}, ["site"]),
  )
  expect(problem(race)).toContain("changed")
  expect(await Bun.file(at.path("site/look.css")).text()).toContain("purple")
  expect(await at.versions("later")).toEqual(["v1 Later"])
  // One page is deleted for good, and another has its name for a while.
  await at.write("site/other.html", "Other")
  await at.show("site")
  const before = await at.versions("site/index.html")
  await at.command("delete", "site", { page: "index.html" })
  await at.rename("site", "index.html", { page: "other.html" })
  expect(await at.versions("site/index.html")).not.toEqual(before)
  await at.rename("site", "other.html", { page: "index.html" })
  expect(await at.versions("site/index.html")).toEqual(before)
})

// Until version 18: what 16.3 and earlier kept.
test("what an earlier release kept becomes versions, and goes with a rename or deletion", async () => {
  const at = await place()
  const { ctx, home, file } = at
  const dir = historyDir(ctx, home)
  const keep = async (name: string, title: string, action: string, body = "") => {
    const html = page(title, title) + body
    await rememberRevision({ ctx, home, file: file(name), html, action })
    // A revision is named by its time.
    await Bun.sleep(2)
  }
  const blank =
    "<!-- draw it here, in the project's own design system --> One sentence on what this part shows."
  await keep("plan", "Plan", "shown", blank)
  await keep("plan", "First", "shown")
  await keep("plan", "First, a", "saved")
  await keep("plan", "First, b", "saved")
  await keep("plan", "Second", "shown")
  await keep("note", "Note", "shown")
  await at.write("plan", "Second")
  await at.write("note", "Note")
  // As an earlier release left it.
  await rm(join(dirname(dir), "versions"), { recursive: true })
  await at.rename("plan", "renamed")
  await at.command("delete", "note")
  expect(await at.versions("renamed")).toEqual(["v1 First", "v2 First, b", "v3 Second"])
  await at.show("plan", "New")
  await at.show("note", "New")
  expect([await at.versions("plan"), await at.versions("note")]).toEqual([["v1 New"], ["v1 New"]])
})

test("two versions differ by section: changed, new and gone, also in a page without named parts", () => {
  const part = (id: string, label: string, text: string) =>
    `<section id="${id}" data-screen-label="${label}"><h2>${label}</h2><div><section>${text}</section></div></section>`
  const words = (from: string, to: string) =>
    pairSections(from, to)
      .filter(({ changed }) => changed)
      .map((pair) => changeWords(pair, 2))
  const top = "<html><head><title>x</title></head><body><h1>Pay</h1>"
  const before = [
    part("a", "1 About", "same"),
    part("b", "2 Retry", "twice"),
    part("c", "3 Cost", "5"),
  ]
  const after = [
    part("a", "1 About", "same"),
    part("x", "2 Outbox", "once"),
    part("n", "3 Risk", "low"),
  ]
  expect(words(top + before.join(""), top + after.join(""))).toEqual([
    "Retry → Outbox",
    "Cost → Risk",
  ])
  expect(words(top + before.join(""), top + before.slice(0, 2).join(""))).toEqual([
    "Cost, gone in version 2",
  ])
  expect(words(top + before.slice(0, 2).join(""), top + before.join(""))).toEqual([
    "Cost, new in version 2",
  ])
  const plain = (title: string, why: string) =>
    `<!doctype html><title>${title}</title><meta name="ql:changed" content="${title}"><h1>Pay</h1>a<h2>Why</h2>${why}`
  expect(words(plain("Round 1", "b"), plain("Round 2", "c"))).toEqual(["Why"])
  expect(words(`${top}<script>1</script>`, `${top}<script>2</script>`)).toEqual([])
})
