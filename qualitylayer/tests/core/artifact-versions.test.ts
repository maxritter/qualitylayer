// What the person was shown stays: one version each, whatever else is written, renamed or joined.
import { afterAll, expect, test } from "bun:test"
import { mkdir, rename, rm, symlink } from "node:fs/promises"
import { dirname, join } from "node:path"
import { newCmd } from "../../src/cli/commands/artifact-new.ts"
import { locateArtifact, type Where } from "../../src/cli/commands/artifact-shared.ts"
import { keepShown } from "../../src/cli/commands/artifact-versions.ts"
import { workspaceCmd } from "../../src/cli/commands/artifact-workspace.ts"
import { applyPageEdit, readPageEdit } from "../../src/core/artifact/page-edit.ts"
import { reviewHolder } from "../../src/core/artifact/review-holder.ts"
import { revisionPage } from "../../src/core/artifact/revision-page.ts"
import { listArtifacts } from "../../src/core/artifact/store.ts"
import { changeWords, pairSections } from "../../src/core/artifact/version-changes.ts"
import { artifactVersions, findVersion } from "../../src/core/artifact/versions.ts"
import { readHistory, readIndex } from "../../src/core/artifact/versions-store.ts"
import { mutateArtifact, readArtifactSource } from "../../src/core/artifact/workspace.ts"
import {
  historyDir,
  keepChangedRevisions,
  rememberRevision,
} from "../../src/core/artifact/workspace-history.ts"
import { type Comment, readComments, writeComments } from "../../src/core/gate/comment-types.ts"
import { registerProject } from "../../src/core/task/store.ts"
import type { Ctx, Fs, Result } from "../../src/ctx.ts"
import { projectList } from "../../src/server/artifacts-list.ts"
import { artifactPage } from "../../src/server/artifacts-locate.ts"
import { artifactWorkspaceWrite } from "../../src/server/artifacts-workspace.ts"
import { page } from "../helpers/shareWorld.ts"
import { cleanWorlds, unwrap, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

/** One checkout of a repository; `beside` is another one of the same. */
async function place(beside?: Awaited<ReturnType<typeof world>>) {
  const made = beside ?? (await world())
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
    ...{ home, file, path, write, run, made },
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
    /** The id a version keeps, whatever its number is. */
    id: async (name: string, title: string) =>
      (await artifactVersions(ctx, home, file(name))).find((each) => each.title === title)?.id ??
      "",
    /** What the App posts. */
    app: (name: string, body: Record<string, unknown>) =>
      artifactWorkspaceWrite(ctx, "project", repo.id, file(name), body),
    /** Where a version's text lies. */
    textFile: async (name: string, version: number, kind: "text" | "page" = "text") => {
      const of = (await readIndex(ctx, home)).names[file(name)] ?? "none"
      const row = (await readHistory(ctx, home, of)).rows[version - 1]
      return join(dirname(historyDir(ctx, home)), "versions", of, row?.[kind] ?? "none")
    },
  }
}

const full = () => Promise.reject(new Error("The disk is full."))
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
  // A history that is a link or cannot be read stops what would add to it.
  const kept = join(dirname(await at.textFile("checkout", 1)), "history.json")
  await rename(kept, `${kept}.kept`)
  await symlink(`${kept}.kept`, kept)
  await at.write("checkout", "Third")
  expect(problem(await at.run("restore", "checkout", { revision: "v2" }))).toContain(
    "cannot be read",
  )
  expect(await at.text("checkout")).toContain("Third")
  await rm(kept)
  await rename(`${kept}.kept`, kept)
  // A new note writes the version anew: where that fails, the one there was is still whole.
  await at.show("checkout")
  const failed = at.through(
    (fs) => ({
      atomicWrite: (path, ...rest) =>
        path.endsWith("history.json") ? full() : fs.atomicWrite(path, ...rest),
    }),
    () => at.show("checkout", undefined, "Three ways"),
  )
  expect(await failed.catch((cause) => cause.message)).toContain("full")
  expect((await findVersion(ctx, home, file("checkout"), "v3"))?.html).toContain("Third")
  await at.show("checkout")
  const three = [...both, "v3 Third: Three ways"]
  expect(await at.versions("checkout")).toEqual(three)
  // Renamed, but the index could not be written: a page that takes the old name is another one.
  let moved = false
  await at.through(
    (fs) => ({
      atomicWrite: async (path, ...rest) => {
        moved ||= await fs.exists(at.path("moved"))
        return moved && path.endsWith("index.json") ? full() : fs.atomicWrite(path, ...rest)
      },
    }),
    () => at.rename("checkout", "moved"),
  )
  await at.show("checkout", "Replacement")
  expect(await at.versions("checkout")).toEqual(["v1 Replacement"])
  expect(await at.versions("moved")).toEqual(three)
  // Two sessions make the same artifact: one of them does, and its page and version stay.
  let other: Promise<unknown> | undefined
  const late = await at.through(
    (fs) => ({
      exists: async (path) => {
        const there = await fs.exists(path)
        if (!other && path === at.path("race")) {
          other = newCmd(at.made.ctx, { repo: at.made.repo, task: null }, "race", { project: true })
          await Bun.sleep(150)
        }
        return there
      },
    }),
    () => at.create("race"),
  )
  const again = (await other) as Result<unknown>
  expect([late.ok, again.ok].filter(Boolean)).toHaveLength(1)
})

test("two checkouts of a repository each have their own draft of a name, with its own versions", async () => {
  const first = await place()
  const { repo, git } = first.made
  await registerProject(first.ctx, repo)
  await git("worktree", "add", "-q", `${repo.root}-two`)
  const beside = { ...repo, root: `${repo.root}-two` }
  await registerProject(first.ctx, beside)
  const second = await place({ ...first.made, repo: beside })
  expect(second.home.repoId).toBe(first.home.repoId)
  await first.show("plan", "A1")
  await first.show("plan", "A2")
  unwrap(await second.create("plan"))
  await Bun.sleep(5)
  await second.show("plan", "B1")
  expect(await first.versions("plan")).toEqual(["v1 A1", "v2 A2"])
  expect(await second.versions("plan")).toEqual(["v1 B1"])
  // The App lists the newest of that name, opens that one and changes no other.
  const { artifacts } = await projectList(first.ctx, {
    ...{ id: repo.id, name: "x", paths: [repo.root, beside.root] },
  } as Parameters<typeof projectList>[1])
  expect(artifacts.map(({ title, version }) => ({ title, version }))).toEqual([
    { title: "B1", version: 1 },
  ])
  const opened = unwrap(await artifactPage(first.ctx, "project", repo.id, first.file("plan")))
  expect(opened.html).toContain("B1")
  // What an earlier release kept under the one name goes to the checkout whose page it is.
  await rm(join(dirname(historyDir(first.ctx, first.home)), "versions"), { recursive: true })
  for (const title of ["B0", "B1"]) {
    const html = page(title, title)
    const kept = { home: first.home, file: first.file("plan"), html, action: "shown" }
    await rememberRevision({ ctx: first.ctx, ...kept })
    await Bun.sleep(2)
  }
  await rm(join(dirname(historyDir(first.ctx, first.home)), "versions"), { recursive: true })
  expect(await second.versions("plan")).toEqual(["v1 B0", "v2 B1"])
  expect(await first.versions("plan")).toEqual([])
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
  // Stopped at any write: the page is the one from before, or the old one with an Undo that works.
  await at.show("use", "One")
  await at.show("use", "Two")
  await at.write("use", "Three")
  for (let stops = 1, done = false; !done; stops++) {
    let writes = 0
    const tried = await at.through(
      (fs) => ({
        atomicWrite: (...args) => {
          writes += 1
          return writes >= stops ? full() : fs.atomicWrite(...args)
        },
      }),
      () => at.run("restore", "use", { revision: "v1" }),
    )
    done = writes < stops
    const used = (await at.text("use")).includes("One")
    expect(used || !tried.ok).toBe(true)
    if (used) await at.command("restore", "use", { undo: true })
    expect(await at.text("use")).toContain("Three")
  }
  await at.show("use")
  expect(await at.versions("use")).toEqual(["v1 One", "v2 Two", "v3 Three"])
  // A damaged text is no copy of what is written over, and the newest one is written again.
  await Bun.write(await at.textFile("use", 3), "damaged")
  await at.command("restore", "use", { revision: "v1" })
  await at.command("restore", "use", { undo: true })
  expect(await at.text("use")).toContain("Three")
  // In the App: an Undo takes back the use it was offered for, and two saves are two versions.
  await registerProject(at.ctx, at.made.repo)
  const expected = async () =>
    unwrap(await readArtifactSource(at.ctx, at.home, at.file("use"))).revision
  const use = async (id: string) =>
    unwrap(await at.app("use", { action: "restore", id, expected: await expected() })) as {
      made: string
    }
  const first = await use("v1")
  const second = await use("v2")
  const undo = async (id: string) =>
    at.app("use", { action: "undoRestore", id, expected: await expected() })
  expect(problem(await undo(first.made))).toContain("Nothing was undone")
  expect(await at.text("use")).toContain("Two")
  unwrap(await undo(second.made))
  unwrap(await undo(first.made))
  const save = async (title: string) =>
    at.app("use", { action: "write", html: page(title, title), expected: await expected() })
  let bob: Promise<unknown> | undefined
  const lock = at.made.ctx.fs.withLock
  await at.through(
    () => ({
      withLock: async (path, work) => {
        const done = await lock(path, work)
        // Between this save and whatever comes after its lock, another session saves.
        if (path.endsWith("workspace.lock") && !bob) {
          const html = page("Bob", "Bob")
          const { ctx, home } = at.made.ctx && { ctx: at.made.ctx, home: at.home }
          const change = {
            action: "write" as const,
            html,
            expected: await expected(),
            keep: true as const,
          }
          bob = mutateArtifact(ctx, home, at.file("use"), change)
          await bob
        }
        return done
      },
    }),
    () => save("Alice"),
  )
  expect((await at.versions("use")).slice(-2)).toEqual(["v4 Alice", "v5 Bob"])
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
  // The page that took the old name is used again, saved and renamed like any other.
  await at.show("one", "Unrelated, better")
  await at.command("restore", "one", { revision: "v1" })
  await at.command("restore", "one", { undo: true })
  await at.rename("one", "unrelated")
  expect(await at.versions("unrelated")).toEqual(["v1 Unrelated", "v2 Unrelated, better"])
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
  // The one that was joined comes back and goes on by itself: what it does changes no copy.
  await at.show("solo", "Solo")
  await at.command("restore", "solo", { revision: "v1" })
  await at.command("join", "three", {}, ["solo"])
  const joined = await at.versions("three")
  await at.command("restore", "solo")
  await at.command("restore", "solo", { revision: "v1" })
  await at.command("restore", "solo", { undo: true })
  await at.show("solo", "Solo, on its own")
  expect(await at.versions("three")).toEqual(joined)
  expect(await at.text("solo")).toContain("on its own")
  await at.command("join", "three", { undo: true })
  expect(await at.versions("three")).toEqual(all)
  expect(await at.versions("solo")).toContain("v3 Solo, on its own")
  // Chosen before a join gave it another number, a version is still that one.
  const third = await at.id("three", "Third")
  await at.command("join", "three", {}, ["aside"])
  const drawn = await findVersion(ctx, home, file("three"), third)
  expect([drawn?.version, drawn?.title]).toEqual([5, "Third"])
  await at.command("join", "three", { undo: true })
  // A comment goes with each join and comes back step by step, to the artifact it was written on.
  await at.command("join", "three", { undo: true })
  const holder = await reviewHolder(ctx, home)
  const note = (id: string, name: string) =>
    ({ id, doc: file(name), remark: id, quote: "", at: 1, by: "human" }) as unknown as Comment
  await writeComments(ctx, holder, [note("of-aside", "aside")])
  await at.command("join", "first", {}, ["aside"])
  await at.command("join", "three", {}, ["first"])
  await at.show("aside", "Another aside")
  const now = await readComments(ctx, holder)
  await writeComments(ctx, holder, [...now, note("of-another", "aside")])
  await at.command("join", "three", {}, ["aside"])
  const places = async () =>
    Object.fromEntries((await readComments(ctx, holder)).map(({ id, doc }) => [id, doc]))
  expect(await places()).toEqual({ "of-aside": file("three"), "of-another": file("three") })
  await at.command("join", "three", { undo: true })
  expect(await places()).toEqual({ "of-aside": file("three"), "of-another": file("aside") })
  await at.command("join", "three", { undo: true })
  expect(await places()).toEqual({ "of-aside": file("first"), "of-another": file("aside") })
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
        path.endsWith("history.json") ? Promise.reject(new Error("EIO")) : fs.readFile(path),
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
  await at.command("restore", "site", { revision: "v2" })
  expect(await drawn("v4")).toBe("red")
  expect(await Bun.file(join(home.root, main)).text()).toContain("color:red")
  expect(await at.versions("site/index.html")).toContain("v4 Site: Version 2 again")
  await at.command("restore", "site", { undo: true })
  expect(await Bun.file(join(home.root, main)).text()).toContain('href="look.css"')
  // Used again with the folder's own styles: when those change, Undo is no longer the way back.
  await at.command("restore", "site", { revision: "v3" })
  await css("green")
  expect(problem(await at.run("restore", "site", { undo: true }))).toContain("Nothing was undone")
  await css("blue")
  await at.command("restore", "site", { undo: true })
  // Its own pictures would make the page too large: that is said, and the page stays.
  const large = `h1{color:black;background:url(big.svg)}`
  await Bun.write(at.path("site/look.css"), large)
  await Bun.write(at.path("site/big.svg"), `<svg>${"x".repeat(8 * 1024 * 1024)}</svg>`)
  await at.show("site")
  await css("blue")
  expect(problem(await at.run("restore", "site", { revision: "v4" }))).toContain("10 MiB")
  // A kept page that is a link, or not what was kept, is never shown as that version.
  const kept = await at.textFile("site/index.html", 1, "page")
  await rename(kept, `${kept}.kept`)
  await Bun.write(kept, await Bun.file(await at.textFile("site/index.html", 3, "page")).text())
  expect(problem(await revisionPage(ctx, home, main, "v1"))).toContain("not what was kept")
  await rm(kept)
  await rename(`${kept}.kept`, kept)
  // Changed while it is joined: it stays, with the change.
  await at.show("later", "Later")
  const race = await at.through(
    (fs) => ({
      atomicWrite: async (path, text, options) => {
        if (path.endsWith("draft.json") || text.includes('"joins":[{')) await css("purple")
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
  // Deleted before the update, and its name used again: each has its own.
  await keep("gone", "Gone", "shown")
  await at.write("gone", "Gone")
  await at.command("delete", "gone")
  await Bun.sleep(2)
  await keep("gone", "Replacement", "shown")
  await at.write("gone", "Replacement")
  // A folder's page was kept without its styles: the first show has them, and each later one is another.
  const linked = '<link rel="stylesheet" href="look.css"></head>'
  await at.write("site/index.html", "Site")
  const source = (await at.text("site/index.html")).replace("</head>", linked)
  await Bun.write(at.path("site/index.html"), source)
  await rememberRevision({
    ctx,
    home,
    file: file("site/index.html"),
    html: source,
    action: "shown",
  })
  await rm(join(dirname(dir), "versions"), { recursive: true })
  for (const colour of ["red", "blue", "purple"]) {
    await Bun.write(at.path("site/look.css"), `h1{color:${colour}}`)
    await at.show("site")
  }
  expect(await at.versions("site/index.html")).toEqual(["v1 Site", "v2 Site", "v3 Site"])
  expect(await at.versions("gone")).toEqual(["v1 Replacement"])
  await at.rename("gone", "replaced")
  await at.command("restore", "gone")
  expect(await at.versions("gone")).toEqual(["v1 Gone"])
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
