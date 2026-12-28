// A new version over the copy that is here: nothing the person had is lost, a failure changes nothing,
// and only the page it is a version of can be replaced.

import { afterAll, describe, expect, mock, test } from "bun:test"
import fsPromises, { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { runCanvas } from "../../src/core/artifact/canvas.ts"
import { keepArtifact } from "../../src/core/artifact/lasting-keep.ts"
import { listArtifacts } from "../../src/core/artifact/store-list.ts"
import { artifactHistory } from "../../src/core/artifact/workspace.ts"
import { initDesignArtifact } from "../../src/core/design/store.ts"
import { type Bundle, contentDigest, textFile, textOf } from "../../src/core/share/bundle.ts"
import { checkBundle, readBundle } from "../../src/core/share/bundle-read.ts"
import { nextVersion, relationOf } from "../../src/core/share/lineage.ts"
import { withBeside } from "../../src/core/share/open-beside.ts"
import { openAsPlan, openOverPlan } from "../../src/core/share/open-plan.ts"
import { saveSharedPage, sharedPages, taskPage } from "../../src/core/share/records.ts"
import { originalIntact, readAdoption } from "../../src/core/task/adoption.ts"
import { setArchived } from "../../src/core/task/archive.ts"
import { loadTask, patchReadme, type Task } from "../../src/core/task/store.ts"
import { sharedFile } from "../../src/server/share.ts"
import { targetOfFile } from "../../src/server/share-target.ts"
import { knownCopies } from "../../src/server/shared-copies.ts"
import { homeOf, later, made, open, opened, page } from "../helpers/shareWorld.ts"
import { cleanWorlds, planned, unwrap, type World, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

const index = (words: string) => textFile("index.html", page(words))
const folder = (files: Bundle["files"]) => made({ shape: "folder", files })

/** Every file under a folder with what it holds. */
async function snapshot(dir: string): Promise<Record<string, string>> {
  const paths = await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: dir, dot: true }))
  const read = paths
    .filter((path) => !path.endsWith(".workspace-lock"))
    .sort()
    .map(async (path) => [path, await readFile(join(dir, path), "utf8")] as const)
  return Object.fromEntries(await Promise.all(read))
}
const artifacts = (w: World) => join(w.cwd, "docs/artifacts")

describe("nothing here is lost", () => {
  test("files changed or added since stay whole beside the new version", async () => {
    const w = await world()
    const styled = (words: string) =>
      textFile("index.html", page(`${words}<link rel="stylesheet" href="main.css">`))
    const first = folder([styled("first"), textFile("main.css", "h1{color:teal}")])
    const { file } = await opened(w, first)
    const dir = join(artifacts(w), "shared-tide")
    await writeFile(join(dir, "main.css"), "body{color:orchid}")
    await writeFile(join(dir, "draft.md"), "My local draft")
    await writeFile(join(dir, "try.js"), "mine()")
    await writeFile(join(dir, ".env"), "MINE=1")
    const config = await readFile(join(dir, "artifact.json"), "utf8")
    const mine = config.replace(/\n\}\s*$/, ',\n  "externalId": 1234567890123456789\n}\n')
    await writeFile(join(dir, "artifact.json"), mine)
    const next = later(first, { files: [styled("second"), textFile("main.css", "h1{color:red}")] })
    expect(await knownCopies(w.ctx, next)).toMatchObject([{ changedHere: true, earlier: "copy" }])

    const result = await opened(w, next, { artifact: file })
    expect(result.earlier?.name).toMatch(/^shared-tide-before-\d{4}-\d\d-\d\d$/)
    expect(result.earlier?.title).toMatch(/^Tide, before \d+ \w+ \d{4}$/)
    const now = await snapshot(dir)
    expect(now["index.html"]).toBe(textOf(styled("second")))
    expect(now["main.css"]).toBe("h1{color:red}")
    // A file that is no part of the page is the person's, wherever the page goes.
    expect(now["draft.md"]).toBe("My local draft")
    expect(now["try.js"]).toBe("mine()")
    expect(now[".env"]).toBe("MINE=1")
    const before = await snapshot(join(artifacts(w), result.earlier?.name ?? ""))
    expect(before).toMatchObject({
      "main.css": "body{color:orchid}",
      "draft.md": "My local draft",
      ".env": "MINE=1",
    })
    expect(before["artifact.json"]).toStartWith(mine.replace(/\n\}\s*$/, ""))
    expect(JSON.parse(before["artifact.json"] ?? "")).toMatchObject({
      kept: expect.stringMatching(/^before \d/),
    })
    // To the byte: only its own file says that it is an earlier version, and the list does.
    expect(before["index.html"]).toBe(textOf(styled("first")))
    const listed = await listArtifacts(w.ctx, homeOf(w), { comments: [] })
    expect(listed.find(({ name }) => name === result.earlier?.name)?.title).toBe(
      result.earlier?.title ?? "",
    )
    expect(listed.find(({ name }) => name === "shared-tide")?.title).toBe("Tide")
  })

  test("one page goes into its History, without a copy; a folder of pages is always kept whole", async () => {
    const w = await world()
    const single = made()
    const one = await opened(w, single)
    await writeFile(join(w.cwd, one.file), page("mine"))
    const newer = later(single, { files: [index("theirs")] })
    expect(await knownCopies(w.ctx, newer)).toMatchObject([{ earlier: "history" }])
    expect((await opened(w, newer, { artifact: one.file })).earlier).toBeUndefined()
    const { revisions } = unwrap(await artifactHistory(w.ctx, homeOf(w), one.file))
    const kept = await Promise.all(
      revisions.map(({ id }) => readFile(join(historyOf(w), `${id}.json`), "utf8")),
    )
    expect(kept.some((text) => text.includes("<h1>mine</h1>"))).toBe(true)

    // More pages than History holds versions, and a name with a backslash where a folder comes.
    const names = Array.from({ length: 61 }, (_, at) => `part-${at}.html`)
    const pages = (words: string) => [index(words), ...names.map((at) => textFile(at, page(words)))]
    const first = made({ shape: "folder", title: "Many", files: pages("first") })
    const many = await opened(w, first)
    const dir = join(artifacts(w), "shared-many")
    for (const name of names) await writeFile(join(dir, name), page("mine"))
    const marked = page("mine").replace(
      "<title>",
      '<title data-at="Inbox > Drafts" id="tab">&copy; ',
    )
    await writeFile(join(dir, "index.html"), marked)
    if (process.platform !== "win32") await writeFile(join(dir, "notes\\draft.txt"), "My draft")
    const next = later(first, { files: [...pages("second"), textFile("notes/a.txt", "a")] })
    expect(await knownCopies(w.ctx, next)).toMatchObject([{ earlier: "copy" }])
    const { earlier } = await opened(w, next, { artifact: many.file })
    const beside = await snapshot(join(artifacts(w), earlier?.name ?? ""))
    for (const name of ["index.html", ...names]) expect(beside[name]).toContain("<h1>mine</h1>")
    expect(beside["index.html"]).toBe(marked)
    if (process.platform !== "win32") expect(beside["notes\\draft.txt"]).toBe("My draft")
  })

  test("a note saved while a version is opened stays, also when opening fails", async () => {
    const w = await world()
    const first = folder([index("first")])
    const { file } = await opened(w, first)
    const note = async (text: string) => {
      const { revision } = unwrap(await runCanvas(w.ctx, homeOf(w), file))
      unwrap(await runCanvas(w.ctx, homeOf(w), file, { kind: "note", text, expected: revision }))
    }
    const notes = async () =>
      unwrap(await runCanvas(w.ctx, homeOf(w), file)).frames.flatMap(({ note: text }) => text ?? [])
    await note("before")
    const target = unwrap(await targetOfFile(w.ctx, "project", w.repo.id, file))
    if (!("artifact" in target)) throw new Error("No artifact")
    const next = later(first, { files: [index("second")], comments: [{ remark: "Theirs" }] })
    const { canvases: _, ...rest } = next
    const came = { ...rest, canvases: new Map() }
    const during = withBeside(w.ctx, homeOf(w), { file, page: came }, async () => {
      await note("meanwhile")
      throw new Error("disk full")
    })
    await expect(during).rejects.toThrow("disk full")
    expect(await notes()).toEqual(expect.arrayContaining(["before", "meanwhile"]))
  })

  test("a page the new version has no more is kept with its notes", async () => {
    const w = await world()
    const first = folder([index("first"), textFile("gone.html", page("gone"))])
    const { file } = await opened(w, first)
    const gone = "docs/artifacts/shared-tide/gone.html"
    const canvas = unwrap(await runCanvas(w.ctx, homeOf(w), gone))
    unwrap(
      await runCanvas(w.ctx, homeOf(w), gone, {
        ...{ kind: "note", text: "Mine to keep", expected: canvas.revision },
      }),
    )
    const { earlier } = await opened(w, later(first, { files: [index("second")] }), {
      artifact: file,
    })
    const there = `docs/artifacts/${earlier?.name}/gone.html`
    const beside = unwrap(await runCanvas(w.ctx, homeOf(w), there))
    expect(beside.frames.map(({ note }) => note)).toContain("Mine to keep")
  })

  test("a file that never travels keeps its words when a folder takes its name", async () => {
    const w = await world()
    const first = folder([index("first")])
    const { file } = await opened(w, first)
    await writeFile(join(artifacts(w), "shared-tide/data"), "My own numbers")
    const next = later(first, { files: [index("second"), textFile("data/main.css", "a{}")] })
    expect(await knownCopies(w.ctx, next)).toMatchObject([{ earlier: "copy" }])
    const { earlier } = await opened(w, next, { artifact: file })
    expect((await snapshot(join(artifacts(w), "shared-tide")))["data/main.css"]).toBe("a{}")
    const beside = await snapshot(join(artifacts(w), earlier?.name ?? ""))
    expect(beside.data).toBe("My own numbers")
  })

  test("the copy keeps the notes as they were; an open comment that comes again is one note", async () => {
    const w = await world()
    const comments = [{ remark: "Make it blue", section: "top" }]
    const first = folder([index("first"), textFile("main.css", "a{}")])
    const { file } = await opened(w, first)
    const next = later(first, {
      files: [index("second"), textFile("main.css", "b{}")],
      comments,
    })
    const { earlier } = await opened(w, next, { artifact: file })
    const notes = async (of: string) =>
      unwrap(await runCanvas(w.ctx, homeOf(w), of)).frames.flatMap(({ note }) => note ?? [])
    expect(await notes(`docs/artifacts/${earlier?.name}/index.html`)).toEqual([])
    expect(await notes(file)).toEqual(["top: Make it blue"])
    await opened(w, later(next, { files: [index("third"), textFile("main.css", "b{}")] }), {
      artifact: file,
    })
    expect(await notes(file)).toEqual(["top: Make it blue"])
  })

  test("a design keeps every screen of the version before", async () => {
    const [anna, w] = [await world(), await world()]
    unwrap(await initDesignArtifact(anna.cwd, "stays", { title: "Stays", purpose: "Rooms" }))
    const at = ".qualitylayer/artifacts/stays/design.json"
    const target = unwrap(await targetOfFile(anna.ctx, "project", anna.repo.id, at))
    const { bundle } = unwrap(await readBundle(unwrap(await sharedFile(anna.ctx, target)).html))
    if (!bundle) throw new Error("No data")
    const { file } = await opened(w, bundle)
    const dir = join(artifacts(w), "shared-stays")
    const tokens = join(dir, "tokens.json")
    await writeFile(tokens, `${await readFile(tokens, "utf8")}\n\n`)
    const mine = await snapshot(dir)
    const { earlier } = await opened(w, later(bundle, { title: "Stays two" }), { artifact: file })
    const kept = await snapshot(join(artifacts(w), earlier?.name ?? ""))
    for (const path of Object.keys(mine).filter((each) => each !== "artifact.json"))
      expect(kept[path]).toBe(mine[path] as string)
  }, 30_000)
})

const historyOf = (w: World) => join(w.root, "home/projects", w.repo.id, "artifacts/revisions")

describe("all or nothing", () => {
  test("a file may become a folder", async () => {
    const w = await world()
    const first = folder([index("first"), textFile("theme.css", "a{}")])
    const { file } = await opened(w, first)
    const next = later(first, {
      files: [index("second"), textFile("theme.css/palette.css", "b{}")],
    })
    await opened(w, next, { artifact: file })
    const now = await snapshot(join(artifacts(w), "shared-tide"))
    expect(now["index.html"]).toBe(page("second"))
    expect(now["theme.css/palette.css"]).toBe("b{}")
  })

  test("a version that cannot be stored leaves every file, note and record as it was", async () => {
    const w = await world()
    const layout = {
      ...{ links: [], pages: ["Explore"] },
      frames: Array.from({ length: 150 }, (_, at) => ({
        ...{ id: `v-${at}`, name: "Tide", page: "Explore", source: "original" },
        ...{ x: 0, y: 0, width: 1280, height: 800, theme: "light" },
      })),
    }
    // Together they are more than a canvas holds, which only shows once they are put together.
    const tooMany = {
      canvases: [textFile("index.html.json", JSON.stringify({ layout, variations: [] }))],
      comments: Array.from({ length: 100 }, () => ({ remark: "Again" })),
    }
    const single = made()
    const whole = folder([index("first"), textFile("a.css", "a{}")])
    for (const bundle of [single, whole]) {
      const { file } = await opened(w, bundle)
      const [files, records] = [await snapshot(artifacts(w)), await sharedPages(w.ctx, w.repo.id)]
      const next = later(bundle, { ...tooMany, files: [index("second"), ...bundle.files.slice(1)] })
      expect((await open(w, next, { artifact: file })).ok).toBe(false)
      expect((await open(w, next)).ok).toBe(false)
      expect(await snapshot(artifacts(w))).toEqual(files)
      expect(await sharedPages(w.ctx, w.repo.id)).toEqual(records)
    }
  })

  test("a folder that cannot take the name leaves the one here in its place", async () => {
    const w = await world()
    const first = folder([index("first"), textFile("a.css", "a{}")])
    const { file } = await opened(w, first)
    const before = await snapshot(artifacts(w))
    const dir = join(artifacts(w), "shared-tide")
    const real = { ...fsPromises }
    // Another program holds the name in the moment the old folder is out of the way.
    let aside: unknown
    const rename: typeof real.rename = async (from, to) => {
      if (from === dir) aside = to
      if (to === dir && from !== aside) throw new Error("EBUSY")
      return real.rename(from, to)
    }
    mock.module("node:fs/promises", () => ({ ...real, rename }))
    try {
      const next = later(first, { files: [index("second"), textFile("a.css", "b{}")] })
      expect((await open(w, next, { artifact: file })).ok).toBe(false)
      expect(aside).toBeDefined()
    } finally {
      mock.module("node:fs/promises", () => real)
    }
    expect(await snapshot(artifacts(w))).toEqual(before)
  })

  test("a design of a closed task is not written over", async () => {
    const w = await world()
    const bundle = folder([index("first"), textFile("a.css", "a{}")])
    const { task, id } = await planned(w)
    const file = join(task.dir, "artifacts/dial/index.html")
    await mkdir(join(task.dir, "artifacts/dial"), { recursive: true })
    await writeFile(file, page("as approved"))
    await saveSharedPage(w.ctx, w.repo.id, {
      ...{ page: taskPage(task.slug, "dial"), title: "Tide", at: 1, content: "" },
      lineage: bundle.lineage,
    })
    const next = later(bundle, { files: [index("theirs"), textFile("a.css", "b{}")] })
    const over = { artifact: "artifacts/dial/index.html", task: id }
    await patchReadme(w.ctx, task, { stage: "shipped" })
    expect((await open(w, next, over)).ok).toBe(false)
    expect(await readFile(file, "utf8")).toBe(page("as approved"))
    await patchReadme(w.ctx, task, { stage: "plan" })
    expect((await open(w, next, over)).ok).toBe(true)
  })

  test("a design that does not draw changes nothing", async () => {
    const [anna, w] = [await world(), await world()]
    unwrap(await initDesignArtifact(anna.cwd, "stays", { title: "Stays", purpose: "" }))
    const at = ".qualitylayer/artifacts/stays/design.json"
    const target = unwrap(await targetOfFile(anna.ctx, "project", anna.repo.id, at))
    const { bundle } = unwrap(await readBundle(unwrap(await sharedFile(anna.ctx, target)).html))
    if (!bundle) throw new Error("No data")
    const { file } = await opened(w, bundle)
    const before = await snapshot(artifacts(w))
    const broken = [...bundle.files, textFile("screens/broken.json", '{"id":"a","root":7}')]
    expect((await open(w, later(bundle, { files: broken }), { artifact: file })).ok).toBe(false)
    expect(await snapshot(artifacts(w))).toEqual(before)
  }, 30_000)
})

test("a design brings only a design's own files", () => {
  const wire = (path: string, text = "{}") => {
    const { bytes } = textFile(path, text)
    return {
      path,
      text,
      bytes: bytes.length,
      sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
    }
  }
  const read = (...paths: string[]) =>
    unwrap(
      checkBundle({
        ...{ v: 1, kind: "artifact", shape: "design", title: "T", entry: "design.json" },
        lineage: made().lineage,
        files: ["design.json", ...paths].map((path) => wire(path)),
      }),
    )
  // A screen can have any name; what a tool would run is no screen.
  const own = ["screens/home.json", "screens/project.json", "screens/settings.json", "tokens.json"]
  expect(read(...own).files.map(({ path }) => path)).toEqual(["design.json", ...own])
  const others = ["evil.js", "index.html", "index.html/sub.html", "screens/a/b.json"]
  const { files, omitted } = read(...others)
  expect(files.map(({ path }) => path)).toEqual(["design.json"])
  expect(omitted).toEqual(others)
  const task = wire("screens/project.json", '{"targets":{"build":{"command":"x"}}}')
  expect(
    checkBundle({
      ...{ v: 1, kind: "artifact", shape: "design", title: "T", entry: "design.json" },
      lineage: made().lineage,
      files: [wire("design.json"), task],
    }).ok,
  ).toBe(false)
})

test("a first page no Windows computer can store travels as one page, with its notes", async () => {
  const w = await world()
  const dir = join(artifacts(w), "tide")
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, "aux.html"), page("Tide"))
  await writeFile(join(dir, "main.css"), "a{}")
  const file = "docs/artifacts/tide/aux.html"
  const { revision } = unwrap(await runCanvas(w.ctx, homeOf(w), file))
  const text = "Mine to keep"
  unwrap(await runCanvas(w.ctx, homeOf(w), file, { kind: "note", text, expected: revision }))
  const target = unwrap(await targetOfFile(w.ctx, "project", w.repo.id, file))
  const { bundle } = unwrap(await readBundle(unwrap(await sharedFile(w.ctx, target)).html))
  expect(bundle).toMatchObject({ shape: "page", canvases: [{ path: "index.html.json" }] })
})

test("a folder whose first page has another name now opens there, and is known again", async () => {
  const w = await world()
  const first = folder([index("first"), textFile("a.css", "a{}")])
  const { file } = await opened(w, first)
  const next = later(first, {
    entry: "home.html",
    files: [textFile("home.html", page("second")), textFile("a.css", "a{}")],
  })
  const result = await opened(w, next, { artifact: file })
  expect(result.file).toBe("docs/artifacts/shared-tide/home.html")
  const config = await readFile(join(artifacts(w), "shared-tide/artifact.json"), "utf8")
  expect(JSON.parse(config)).toMatchObject({ entry: "home.html" })
  expect(await knownCopies(w.ctx, next)).toMatchObject([
    { relation: "same", round: 2, file: result.file },
  ])
})

describe("versions", () => {
  test("a page that went back to what it was is still the latest", async () => {
    const w = await world()
    await mkdir(artifacts(w), { recursive: true })
    const at = join(artifacts(w), "tide.html")
    const rounds = []
    for (const words of ["A", "B", "A"]) {
      await writeFile(at, page(words))
      const target = unwrap(
        await targetOfFile(w.ctx, "project", w.repo.id, "docs/artifacts/tide.html"),
      )
      const { bundle } = unwrap(await readBundle(unwrap(await sharedFile(w.ctx, target)).html))
      if (bundle) rounds.push(bundle.lineage)
    }
    const [one, two, three] = rounds
    if (!one || !two || !three) throw new Error("Three versions")
    expect(rounds.map(({ round }) => round)).toEqual([1, 2, 3])
    expect(relationOf(two, three)).toBe("older")
    expect(relationOf(one, three)).toBe("older")
    expect(relationOf(three, two)).toBe("newer")
  })

  test("what a page says about itself is part of what it holds", () => {
    const base = made({ shape: "folder", files: [index("a"), textFile("b.html", page("b"))] })
    const last = { lineage: nextVersion(undefined, "x"), content: contentDigest(base) }
    expect(nextVersion(last, contentDigest(Object.assign({}, base, { sharedAt: 9 })))).toBe(
      last.lineage,
    )
    for (const over of [{ entry: "b.html" }, { purpose: "High water" }, { title: "Ebb" }])
      expect(nextVersion(last, contentDigest({ ...base, ...over })).round).toBe(2)
    expect(contentDigest({ ...base, type: "bugfix" })).not.toBe(contentDigest(base))
  })
})

describe("only the page it is a version of is replaced", () => {
  const refused = { ok: false, error: { code: "share_refused", reason: "refused" } }

  test("no page that was never shared, or is a version of something else", async () => {
    const w = await world()
    await mkdir(artifacts(w), { recursive: true })
    await writeFile(join(artifacts(w), "mine.html"), page("mine"))
    const { file } = await opened(w, made())
    for (const artifact of ["docs/artifacts/mine.html", file]) {
      const before = await readFile(join(w.cwd, artifact), "utf8")
      expect(await open(w, made(), { artifact })).toMatchObject(refused)
      expect(await readFile(join(w.cwd, artifact), "utf8")).toBe(before)
    }
  })

  test("no artifact of the Library, also when it was shared from there", async () => {
    const w = await world()
    const from = join(w.root, "library.html")
    await writeFile(from, page("lasting"))
    unwrap(
      await keepArtifact(w.ctx, w.cwd, from, {
        ...{ name: "tide", title: "Tide", purpose: "", where: "repository" },
      }),
    )
    const artifact = ".qualitylayer/artifacts/tide/index.html"
    const target = unwrap(await targetOfFile(w.ctx, "project", w.repo.id, artifact))
    const { bundle } = unwrap(await readBundle(unwrap(await sharedFile(w.ctx, target)).html))
    if (!bundle) throw new Error("No data")
    const next = later(bundle, { files: [index("theirs"), ...bundle.files.slice(1)] })
    expect(await knownCopies(w.ctx, next)).toEqual([])
    expect(await open(w, next, { artifact })).toMatchObject(refused)
    expect(await readFile(join(w.cwd, artifact), "utf8")).toBe(page("lasting"))
  })

  test("no design of a task it never belonged to, in this project or another", async () => {
    const [w, other] = [await world(), await world()]
    // One home for both, as on one computer.
    const second = { ...other, ctx: { ...other.ctx, home: w.ctx.home } }
    const { registerProject } = await import("../../src/core/task/store.ts")
    await registerProject(second.ctx, second.repo)
    const bundle = made()
    for (const at of [w, second]) {
      const { task } = await planned(at)
      const file = join(task.dir, "artifacts/secret.html")
      await mkdir(join(task.dir, "artifacts"), { recursive: true })
      await writeFile(file, page("secret"))
      const over = { artifact: "artifacts/secret.html", task: `${at.repo.id}~${task.slug}` }
      expect(await open(w, bundle, over)).toMatchObject(refused)
      if (at === second) {
        // Even one with the same history: it is another project's.
        await saveSharedPage(at.ctx, at.repo.id, {
          ...{ page: taskPage(task.slug, "secret"), title: "Tide", at: 1, content: "" },
          lineage: bundle.lineage,
        })
        expect(await open(w, bundle, over)).toMatchObject(refused)
      }
      expect(await readFile(file, "utf8")).toBe(page("secret"))
    }
  }, 60_000)
})

describe("a later version of a plan", () => {
  const plan = (over: Partial<Bundle> = {}) =>
    made({
      ...{ kind: "plan", title: "Tide dial", files: [index("The plan")] },
      documents: [textFile("plan.md", "# Tide dial\n\nOne dial.")],
      designs: [textFile("login.html", page("Login one")), textFile("old.html", page("Old"))],
      ...over,
    })
  const read = (task: Task, path: string) => readFile(join(task.dir, path), "utf8")
  const start = async (w: World, bundle: Bundle) => unwrap(await openAsPlan(w.ctx, w.repo, bundle))

  test("a plan opened outside an agent's session has nobody at work on it", async () => {
    const w = await world()
    const task = await start(w, plan())
    expect(await w.ctx.fs.exists(join(task.runtimeDir, "session.json"))).toBe(false)
  })

  test("brings its designs along and keeps every text of the one before", async () => {
    const w = await world()
    const first = plan()
    const task = await start(w, first)
    await writeFile(join(task.dir, "artifacts/dial.html"), page("The planner's own"))
    const next = later(first, {
      documents: [textFile("plan.md", "# Tide dial\n\nTwo dials.")],
      designs: [
        textFile("login.html", page("Login two")),
        textFile("dial.html", page("Their dial")),
      ],
    })
    unwrap(await openOverPlan(w.ctx, w.repo, task, next))
    expect(await read(task, "artifacts/login.html")).toBe(page("Login two"))
    // A design of the planner's own is not the plan's to replace.
    expect(await read(task, "artifacts/dial.html")).toBe(page("The planner's own"))
    expect(await read(task, "artifacts/dial-2.html")).toBe(page("Their dial"))
    const record = await readAdoption(w.ctx, task)
    expect(record?.lineage?.round).toBe(2)
    const documents = record?.documents?.map(({ file }) => file) ?? []
    expect(documents.some((file) => file.endsWith("/old.html"))).toBe(false)
    expect(await originalIntact(w.ctx, task)).toBe(true)
    expect(await read(task, "original/plan.md")).toContain("One dial.")
    expect(await read(task, "original/designs/old.html")).toBe(page("Old"))
    expect(await read(task, "original/version-1-original-plan.html")).toContain("The plan")
  }, 30_000)

  test("takes no name with a meaning of its own, and no file that is no page", async () => {
    const w = await world()
    const names = ["selection-0123456789abcdef0123.html", "show-me-a.html", "page-plan.html"]
    const task = await start(
      w,
      plan({
        designs: [...names, "script.js", "words.html"].map((name) =>
          textFile(name, name === "words.html" ? "no page" : page(name)),
        ),
      }),
    )
    const written = Object.keys(await snapshot(join(task.dir, "artifacts")))
    expect(written.sort()).toEqual(names.map((name) => `shared-${name}`).sort())
  }, 30_000)

  test("goes only into the task that started from it, whole or not at all", async () => {
    const [w, other] = [await world(), await world()]
    const [first, second] = [plan(), plan()]
    const [task, unrelated] = [await start(w, first), await start(other, second)]
    const files = await snapshot(unrelated.dir)
    const next = later(first, { files: [index("Another plan")] })
    expect((await openOverPlan(other.ctx, other.repo, unrelated, next)).ok).toBe(false)
    expect(await snapshot(unrelated.dir)).toEqual(files)

    const before = await snapshot(task.dir)
    const { fs } = w.ctx
    const failing = {
      ...w.ctx,
      fs: {
        ...fs,
        atomicWrite: (async (path: string, ...rest) => {
          if (path.endsWith("adoption.json")) throw new Error("disk full")
          return fs.atomicWrite(path, ...rest)
        }) as typeof fs.atomicWrite,
      },
    }
    expect((await openOverPlan(failing, w.repo, task, next)).ok).toBe(false)
    const after = await snapshot(task.dir)
    for (const [path, text] of Object.entries(before)) expect(after[path]).toBe(text)
    expect(await originalIntact(w.ctx, task)).toBe(true)
  }, 30_000)

  test("goes into no task that was archived", async () => {
    const w = await world()
    const first = plan()
    const task = await start(w, first)
    await setArchived(w.ctx, task, true)
    const next = later(first, { files: [index("Another plan")] })
    expect(await knownCopies(w.ctx, next)).toMatchObject([{ replace: false }])
    expect((await openOverPlan(w.ctx, w.repo, task, next)).ok).toBe(false)
  }, 30_000)

  test("tells that the plan was worked on since", async () => {
    const w = await world()
    const first = plan()
    const task = await start(w, first)
    const next = later(first, { title: "Tide dial two" })
    expect(await knownCopies(w.ctx, next)).toMatchObject([{ kind: "task", changedHere: false }])
    const file = join(task.dir, "01-plan.md")
    await writeFile(file, `${await readFile(file, "utf8")}\n## Summary\n\nMapped by the planner.\n`)
    expect(await knownCopies(w.ctx, next)).toMatchObject([{ kind: "task", changedHere: true }])
    expect((await loadTask(w.ctx, w.repo, task.slug))?.stage).toBe("plan")
  }, 30_000)
})
