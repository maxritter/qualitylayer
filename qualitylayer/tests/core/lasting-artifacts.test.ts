// Lasting artifacts in the repository: `.qualitylayer/artifacts/<name>/artifact.json`, its files in the folder
// or in the `source` folder, and what the guard refuses (a source that leaves the repository, a link,
// a link that is not https, an artifact.json that is broken). A broken artifact is listed with its
// reason and never breaks the list.

import { afterAll, describe, expect, spyOn, test } from "bun:test"
import { mkdir, symlink, writeFile } from "node:fs/promises"
import { basename, join } from "node:path"
import {
  draftOnFrom,
  folderArtifactOf,
  isArtifactDoc,
  lastingDocOf,
  parseDraftOn,
} from "../../src/core/artifact/format.ts"
import {
  blobId,
  cleanLink,
  cleanSource,
  listLasting,
  parseLastingConfig,
  readLasting,
} from "../../src/core/artifact/lasting.ts"
import { config, page, type World, world } from "../helpers/lastingWorld.ts"

const worlds: World[] = []
afterAll(async () => {
  for (const w of worlds) await w.cleanup()
})
async function fresh() {
  const w = await world()
  worlds.push(w)
  return { w, repo: await w.repo("site") }
}

test("fresh artifact repositories keep local identity and isolated spaced hook paths without configuration writer children", async () => {
  const w = await world()
  worlds.push(w)
  const commands: string[][] = []
  const spawn = Bun.spawn
  const observe = spyOn(Bun, "spawn").mockImplementation(((...args: unknown[]) => {
    const command = args[0]
    if (Array.isArray(command) && basename(String(command[0])) === "git")
      commands.push(command.map(String))
    return Reflect.apply(spawn, Bun, args)
  }) as typeof Bun.spawn)
  const repo = await w.repo("fixture with spaces").finally(() => observe.mockRestore())
  expect(commands.filter((command) => command[2] === "config")).toEqual([])
  expect((await repo.git("config", "--local", "user.email")).trim()).toBe("test@example.com")
  expect((await repo.git("config", "--local", "user.name")).trim()).toBe("Test")
  expect((await repo.git("config", "--local", "commit.gpgsign")).trim()).toBe("false")
  expect((await repo.git("config", "--local", "core.hooksPath")).trim()).toBe(
    join(w.root, "fixture with spaces-hooks"),
  )
  expect((await repo.git("log", "-1", "--format=%an <%ae>")).trim()).toBe("Test <test@example.com>")
  const second = await w.repo("another fixture")
  await second.git("config", "--local", "user.name", "Second fixture")
  expect((await repo.git("config", "--local", "user.name")).trim()).toBe("Test")
  expect((await second.git("config", "--local", "core.hooksPath")).trim()).toBe(
    join(w.root, "another fixture-hooks"),
  )
  expect(await Bun.file(join(repo.dir, "README.md")).text()).toBe("# fixture with spaces\n")
})

const ARTIFACTS = ".qualitylayer/artifacts"

describe("the names that point at a lasting artifact's page", () => {
  test("a page of a lasting artifact is an artifact doc; nothing that climbs or nests is", () => {
    const good = `${ARTIFACTS}/app-model/index.html`
    expect(isArtifactDoc(good)).toBe(true)
    expect(folderArtifactOf(good)).toEqual({
      root: ARTIFACTS,
      name: "app-model",
      page: "index.html",
    })
    expect(lastingDocOf(good)).toEqual({ name: "app-model", page: "index.html" })
    expect(lastingDocOf("docs/artifacts/app-model/index.html")).toBeNull()
    for (const bad of [
      `${ARTIFACTS}/App/index.html`,
      `${ARTIFACTS}/a/b/c.html`,
      `${ARTIFACTS}/a/../b/index.html`,
      `${ARTIFACTS}/a/.x.html`,
      `${ARTIFACTS}/a/style.css`,
      `${ARTIFACTS}/index.html`,
      `/${ARTIFACTS}/a/index.html`,
      `.qualitylayer/other/a/index.html`,
    ])
      expect(isArtifactDoc(bad), bad).toBe(false)
  })

  test("a draft says what it was copied from in a meta tag or in artifact.json", () => {
    expect(parseDraftOn("app-model")).toEqual({ artifact: "app-model" })
    expect(parseDraftOn("app-model/sidebar")).toEqual({
      artifact: "app-model",
      page: "sidebar.html",
    })
    expect(parseDraftOn(" app-model/sidebar.html ")).toEqual({
      artifact: "app-model",
      page: "sidebar.html",
    })
    for (const bad of ["", "App", "a/b/c", "a/../b", "a/.x", "../a"])
      expect(parseDraftOn(bad), bad).toBeNull()
    const blob = "a".repeat(40)
    expect(
      draftOnFrom({
        artifact: "app-model",
        project: "p-1",
        page: "home.html",
        base: { "home.html": blob, "css/app.css": blob, "../x": blob, "bad.html": "zz" },
      }),
    ).toEqual({
      artifact: "app-model",
      project: "p-1",
      page: "home.html",
      base: { "home.html": blob, "css/app.css": blob },
    })
    expect(draftOnFrom({ artifact: "App" })).toBeNull()
    expect(draftOnFrom("app-model")).toBeNull()
    expect(draftOnFrom(null)).toBeNull()
  })
})

describe("artifact.json", () => {
  test("reads the format and keeps what it needs", () => {
    const read = parseLastingConfig(
      JSON.stringify({
        v: 1,
        title: "  App   Model ",
        purpose: "Every screen",
        entry: "index.html",
        source: "./qualitylayer//artifacts/app/app-model/",
        claudeDesign: "https://claude.ai/design/p/0d180a5e-120a-41b9-ba5d-50083dc6add8",
      }),
    )
    expect(read.ok && read.data).toEqual({
      v: 1,
      title: "App Model",
      purpose: "Every screen",
      entry: "index.html",
      source: "qualitylayer/artifacts/app/app-model",
      claudeDesign: "https://claude.ai/design/p/0d180a5e-120a-41b9-ba5d-50083dc6add8",
    })
    const minimal = parseLastingConfig('{"v":1,"title":"Site"}')
    expect(minimal.ok && minimal.data).toEqual({ v: 1, title: "Site", purpose: "" })
  })

  test("refuses each thing that does not read, with its reason", () => {
    const why = (text: string) => {
      const read = parseLastingConfig(text)
      return read.ok ? "ok" : read.error.message
    }
    expect(why("{broken")).toContain("not valid JSON")
    expect(why("[1]")).toContain("JSON object")
    expect(why('{"v":2,"title":"x"}')).toContain("v 1")
    expect(why('{"v":1}')).toContain("title")
    expect(why('{"v":1,"title":"  "}')).toContain("title")
    expect(why(`{"v":1,"title":"${"x".repeat(121)}"}`)).toContain("120")
    expect(why('{"v":1,"title":"x","purpose":3}')).toContain("purpose")
    expect(why('{"v":1,"title":"x","entry":"../x.html"}')).toContain("entry")
    expect(why('{"v":1,"title":"x","entry":"a.txt"}')).toContain("entry")
    expect(why('{"v":1,"title":"x","claudeDesign":"http://claude.ai/design"}')).toContain("https")
    expect(why('{"v":1,"title":"x","claudeDesign":"javascript:alert(1)"}')).toContain("https")
    expect(why('{"v":1,"title":"x","claudeDesign":"https://me:pw@claude.ai/d"}')).toContain("login")
    expect(why('{"v":1,"title":"x","claudeDesign":"not a link"}')).toContain("address")
    expect(why('{"v":1,"title":"x","source":"/etc"}')).toContain("source")
    expect(why('{"v":1,"title":"x","source":"../outside"}')).toContain("leaves")
    expect(why('{"v":1,"title":"x","source":"a/../../outside"}')).toContain("leaves")
  })

  test("a source is relative, inside, and not in .git", () => {
    for (const bad of [
      "",
      " ",
      "/etc",
      "C:\\x",
      "a\\b",
      "..",
      "../a",
      "a/../..",
      ".git",
      ".git/hooks",
      ".",
      "./",
    ])
      expect(cleanSource(bad).ok, JSON.stringify(bad)).toBe(false)
    expect(cleanSource("a/b").ok && cleanSource("a/b")).toEqual({ ok: true, data: "a/b" })
    const tidy = cleanSource("./a//b/./c/")
    expect(tidy.ok && tidy.data).toBe("a/b/c")
  })

  test("a link is https with no login, and short", () => {
    expect(cleanLink("https://claude.ai/design/p/1").ok).toBe(true)
    for (const bad of [
      "",
      "http://x.test",
      "ftp://x.test",
      "https://u:p@x.test",
      `https://x.test/${"a".repeat(600)}`,
    ])
      expect(cleanLink(bad).ok, bad).toBe(false)
  })
})

describe("reading a lasting artifact from a repository", () => {
  test("its files are in its own folder: pages, the entry first", async () => {
    const { repo } = await fresh()
    await repo.write({
      [`${ARTIFACTS}/site/artifact.json`]: config({ entry: "home.html" }),
      [`${ARTIFACTS}/site/index.html`]: page("Index"),
      [`${ARTIFACTS}/site/home.html`]: page("Home"),
      [`${ARTIFACTS}/site/app.js`]: "x",
    })
    const read = await readLasting(repo.dir, "site")
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.data.pages).toEqual(["home.html", "index.html"])
    expect(read.data.dir).toBe(join(repo.dir, ARTIFACTS, "site"))
    expect(read.data.folder).toBe(`${ARTIFACTS}/site`)
    expect(read.data.config.title).toBe("App Model")
  })

  test("its files are in a `source` folder of the repository, which stays where it is", async () => {
    const { repo } = await fresh()
    await repo.write({
      "artifacts/app/app-model/index.html": page("App Model"),
      "artifacts/app/app-model/App.jsx": "x",
      [`${ARTIFACTS}/app-model/artifact.json`]: config({ source: "artifacts/app/app-model" }),
    })
    const read = await readLasting(repo.dir, "app-model")
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.data.dir).toBe(join(repo.dir, "artifacts", "app", "app-model"))
    expect(read.data.folder).toBe("artifacts/app/app-model")
    expect(read.data.pages).toEqual(["index.html"])
  })

  test("a source that leaves the repository is refused, by name, by path, by link", async () => {
    const { w, repo } = await fresh()
    await mkdir(join(w.root, "elsewhere"))
    await writeFile(join(w.root, "elsewhere", "index.html"), page("SECRET"))
    await repo.write({ "real/index.html": page("Real") })
    await symlink(join(w.root, "elsewhere"), join(repo.dir, "link-out"))
    await symlink(join(repo.dir, "real"), join(repo.dir, "link-in"))
    await mkdir(join(repo.dir, "pack"))
    await symlink(join(w.root, "elsewhere"), join(repo.dir, "pack", "escape"))
    const cases: Record<string, string> = {
      climb: "../elsewhere",
      deep: "real/../../elsewhere",
      absolute: join(w.root, "elsewhere"),
      git: ".git",
      "link out": "link-out",
      "link in": "link-in",
      "through a link": "pack/escape",
      missing: "nowhere",
    }
    for (const [name, source] of Object.entries(cases)) {
      await repo.write({
        [`${ARTIFACTS}/${name.replaceAll(" ", "-")}/artifact.json`]: config({ source }),
      })
      const read = await readLasting(repo.dir, name.replaceAll(" ", "-"))
      expect(read.ok, name).toBe(false)
      expect(JSON.stringify(read), name).not.toContain("SECRET")
    }
    const text = async (name: string) => {
      const read = await readLasting(repo.dir, name)
      return read.ok ? "" : read.error.message
    }
    expect(await text("link-out")).toContain("symbolic link")
    expect(await text("through-a-link")).toContain("symbolic link")
    expect(await text("climb")).toContain("leaves")
  })

  test("an artifact folder or artifact.json that is a link is refused", async () => {
    const { w, repo } = await fresh()
    await mkdir(join(w.root, "stash"))
    await writeFile(join(w.root, "stash", "artifact.json"), config())
    await writeFile(join(w.root, "stash", "index.html"), page("Stash"))
    await mkdir(join(repo.dir, ARTIFACTS), { recursive: true })
    await symlink(join(w.root, "stash"), join(repo.dir, ARTIFACTS, "linked"))
    await mkdir(join(repo.dir, ARTIFACTS, "cfg"))
    await writeFile(join(repo.dir, ARTIFACTS, "cfg", "index.html"), page("Cfg"))
    await symlink(
      join(w.root, "stash", "artifact.json"),
      join(repo.dir, ARTIFACTS, "cfg", "artifact.json"),
    )
    expect((await readLasting(repo.dir, "linked")).ok).toBe(false)
    const cfg = await readLasting(repo.dir, "cfg")
    expect(!cfg.ok && cfg.error.message).toContain("artifact.json")
    const listed = await listLasting(repo.dir)
    expect(listed.map((e) => [e.name, e.ok])).toEqual([
      ["cfg", false],
      ["linked", false],
    ])
  })

  test("a symbolic link as .qualitylayer itself lists nothing", async () => {
    const { w, repo } = await fresh()
    await mkdir(join(w.root, "stash", "artifacts", "x"), { recursive: true })
    await writeFile(join(w.root, "stash", "artifacts", "x", "artifact.json"), config())
    await writeFile(join(w.root, "stash", "artifacts", "x", "index.html"), page("X"))
    await symlink(join(w.root, "stash"), join(repo.dir, ".qualitylayer"))
    expect(await listLasting(repo.dir)).toEqual([])
    expect((await readLasting(repo.dir, "x")).ok).toBe(false)
  })

  test("an artifact.json that does not read lists the artifact as broken, with the reason, among the others", async () => {
    const { repo } = await fresh()
    await repo.write({
      [`${ARTIFACTS}/good/artifact.json`]: config({ title: "Good" }),
      [`${ARTIFACTS}/good/index.html`]: page("Good"),
      [`${ARTIFACTS}/syntax/artifact.json`]: "{nope",
      [`${ARTIFACTS}/syntax/index.html`]: page("Syntax"),
      [`${ARTIFACTS}/nocfg/index.html`]: page("No config"),
      [`${ARTIFACTS}/nopages/artifact.json`]: config(),
      [`${ARTIFACTS}/noentry/artifact.json`]: config({ entry: "missing.html" }),
      [`${ARTIFACTS}/noentry/index.html`]: page("Index"),
      [`${ARTIFACTS}/Bad_Name/artifact.json`]: config(),
      [`${ARTIFACTS}/big/artifact.json`]: ` ${"x".repeat(70_000)}`,
      [`${ARTIFACTS}/big/index.html`]: page("Big"),
      [`${ARTIFACTS}/stray.txt`]: "not an artifact",
    })
    const listed = await listLasting(repo.dir)
    expect(listed.map((e) => e.name)).toEqual(["big", "good", "noentry", "nopages", "syntax"])
    const reasons = Object.fromEntries(listed.map((e) => [e.name, e.ok ? "" : e.reason]))
    expect(listed.find((e) => e.name === "good")?.ok).toBe(true)
    expect(reasons.syntax).toContain("not valid JSON")
    expect(reasons.nocfg).toBeUndefined()
    expect(reasons.nopages).toContain("no page")
    expect(reasons.noentry).toContain("missing.html")
    expect(reasons.big).toContain("too big")
  })

  test("nothing listed when the repository has no lasting artifacts", async () => {
    const { repo } = await fresh()
    expect(await listLasting(repo.dir)).toEqual([])
  })
})

describe("blob ids", () => {
  test("are git's own for a plain file", async () => {
    const { repo } = await fresh()
    await repo.write({ "a.html": page("A") })
    const bytes = new Uint8Array(await Bun.file(join(repo.dir, "a.html")).arrayBuffer())
    const run = await repo.ctx.git.run(repo.dir, ["hash-object", "a.html"])
    expect(blobId(bytes)).toBe(run.stdout.trim())
  })
})
