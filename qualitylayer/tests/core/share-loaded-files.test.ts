// What a shared folder is made of: its pages and what they load, on the way out as on the way in.

import { afterAll, expect, test } from "bun:test"
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { projectRuntimeDir } from "../../src/core/paths.ts"
import { withBlock } from "../../src/core/share/block.ts"
import { textFile, textOf, writeBundle } from "../../src/core/share/bundle.ts"
import { gatherArtifact } from "../../src/core/share/gather.ts"
import { loadedFiles } from "../../src/core/share/loaded-files.ts"
import { nameFor } from "../../src/core/share/open-artifact.ts"
import { neutralName, travelName } from "../../src/core/share/paths.ts"
import { sharedPages } from "../../src/core/share/records.ts"
import { packFolderPage } from "../../src/server/artifact-pack.ts"
import { readShared } from "../../src/server/open-shared.ts"
import { targetOfFile } from "../../src/server/share-target.ts"
import { readStart, startFromDesign } from "../../src/server/task-design.ts"
import { later, made, opened, page } from "../helpers/shareWorld.ts"
import { cleanWorlds, unwrap, type World, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

const loads = (...paths: string[]) =>
  page(`Cards${paths.map((path) => `<script src="${path}"></script>`).join("")}`)
const travelling = (files: Record<string, string>) =>
  loadedFiles(Object.entries(files).map(([path, text]) => textFile(path, text)))
const names = (files: { path: string }[]) => files.map(({ path }) => path).sort()

/** Names a build tool or an agent takes for its own; the review found the first ones. */
const TOOLS = [
  ...["karma.conf.js", "jest.setup.js", "vitest.workspace.ts", "vite.config.js", "gulpfile.js"],
  ...["crush.json", "wrangler.json", "project.json", "angular.json", "crush.local.json", "nx.json"],
  ...["vite.con\uFB01g.js", "t\u017Fconfig.json", "package.j\u017Fon"],
]

/**
 * What each runner picks up without being told, from its documentation. `pytest` and Go look for kinds
 * of file no page is made of.
 */
const RUNNERS: Record<string, string[]> = {
  "node --test": [
    ...["**/*.test.{js,cjs,mjs,ts,cts,mts}", "**/*-test.{js,cjs,mjs,ts,cts,mts}"],
    ...["**/*_test.{js,cjs,mjs,ts,cts,mts}", "**/test-*.{js,cjs,mjs,ts,cts,mts}"],
    ...["**/test.{js,cjs,mjs,ts,cts,mts}", "**/test/**/*.{js,cjs,mjs,ts,cts,mts}"],
  ],
  "bun test": ["**/*{.test,_test,.spec,_spec}.{js,jsx,ts,tsx,mjs,cjs,mts,cts}"],
  Jest: [
    "**/__tests__/**/*.{js,jsx,ts,tsx,mjs,cjs}",
    "**/{,*.}{spec,test}.{js,jsx,ts,tsx,mjs,cjs}",
    "**/__mocks__/**/*.{js,jsx,ts,tsx}",
  ],
  Vitest: [
    "**/*.{test,spec}.{js,jsx,ts,tsx,mjs,cjs}",
    "**/*.{bench,benchmark}.{js,jsx,ts,tsx,mjs,cjs}",
    "**/*.{test,spec}-d.{ts,tsx}",
  ],
  Playwright: ["**/*.{spec,test}.{js,jsx,ts,tsx,mjs,cjs}"],
  Mocha: ["**/{test,spec}/*.{js,cjs,mjs}"],
  Jasmine: ["**/spec/**/*[sS]pec.{js,mjs}"],
  Cypress: ["**/*.cy.{js,jsx,ts,tsx}", "**/cypress/e2e/**/*.{js,jsx,ts,tsx}"],
  pytest: ["**/test_*.py", "**/*_test.py"],
  Go: ["**/*_test.go"],
}
/** A path each runner takes, one for every pattern or more, plus spellings a Mac takes for the same. */
const HOSTILE = [
  ...["evil.test.js", "a-test.mjs", "a_test.ts", "test-a.cjs", "test.js", "test/a.js"],
  ...["a.spec.ts", "a_spec.js", "spec.js", "__tests__/a.js", "__mocks__/a.js", "a.bench.ts"],
  ...["a.test-d.ts", "spec/a.js", "sub/tests/deep/a.js", "spec/ASpec.js", "a.cy.js"],
  ...["cypress/e2e/a.js", "e2e/a.js", "Test/b.js", "TESTS/a.js", "myTest.js", "\uFF54est.js"],
  ...["te\u017Ft/a.js", "a.stories.tsx", "a.benchmark.js", "tests2/a.js"],
]
const takes = (patterns: string[], path: string) =>
  patterns.some((pattern) => new Bun.Glob(pattern).match(path))
const stored = (title: string, paths: string[]) => {
  const files = [
    textFile("index.html", loads(...paths)),
    ...paths.map((path) => textFile(path, "ran()")),
  ]
  const bundle = made({ shape: "folder", title, files })
  return withBlock(page("Cards"), writeBundle(bundle) ?? "")
}
const TITLES = ["Test", "Tests", "e2e", "Spec", "Login tests", "__tests__", "E2E Test", "Cypress"]

test("no name of a received page is one a test runner looks for", async () => {
  for (const [runner, patterns] of Object.entries(RUNNERS)) {
    // Each pattern is a real one: it takes a hostile name, unless it is for a kind that never comes.
    if (!["pytest", "Go"].includes(runner))
      for (const pattern of patterns)
        expect([pattern, HOSTILE.some((each) => takes([pattern], each))]).toEqual([pattern, true])
    for (const path of ["test_a.py", "a_test.py", "a_test.go"]) expect(travelName(path)).toBeNull()
    for (const title of TITLES)
      for (const path of HOSTILE) {
        const name = nameFor({ title, shape: "folder" })
        expect(name).toStartWith("shared-")
        const at = `docs/artifacts/${name}/${travelName(path)}`
        expect([runner, at, takes(patterns, at)]).toEqual([runner, at, false])
        expect([runner, at, takes(patterns, at.toLowerCase())]).toEqual([runner, at, false])
      }
  }
})

/** Runs node's and bun's own tests in the project, and returns what wrote its name into `ran`. */
async function runners(w: World, ran: string): Promise<string> {
  const env = { PATH: process.env.PATH ?? "", HOME: w.root }
  for (const [program = "", ...args] of [
    ["node", "--test"],
    [process.execPath, "test"],
  ])
    if (Bun.which(program))
      await Bun.spawn([program, ...args], { cwd: w.cwd, env, stdout: "ignore", stderr: "ignore" })
        .exited
  return readFile(ran, "utf8").catch(() => "")
}

test("node and bun run nothing of a folder with hostile names, and the page still loads it all", async () => {
  const w = await world()
  const ran = join(w.root, "ran.txt")
  const script = `require("node:fs").appendFileSync(${JSON.stringify(ran)}, __filename + "\\n")`
  const hostile = HOSTILE.filter((path) => /\.c?js$/.test(path))
  for (const title of ["Test", "Tests", "Spec"]) {
    const bundle = unwrap(await readShared(stored(title, hostile))).bundle
    for (const file of bundle?.files ?? [])
      if (file.path.endsWith("js")) file.bytes = new TextEncoder().encode(script)
    expect(bundle?.files).toHaveLength(hostile.length + 1)
    const { name, file } = await opened(w, bundle)
    const packed = unwrap(await packFolderPage(join(w.cwd, "docs/artifacts", name), "index.html"))
    expect([packed.left, packed.files.length]).toEqual([[], hostile.length])
    expect(file).toContain("shared-part")
  }
  expect(await runners(w, ran)).toBe("")
  // The same script under one of those names is run: the runners do look here.
  await mkdir(join(w.cwd, "docs/artifacts/test"), { recursive: true })
  await writeFile(join(w.cwd, "docs/artifacts/test/a.test.js"), script)
  expect(await runners(w, ran)).toContain("a.test.js")
}, 60_000)

/** Picks that look random and are the same in every run. */
const picker = (seed: number) => {
  let state = seed
  return (of: number) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0
    return (state >>> 8) % of
  }
}
const WORDS =
  "test test test test spec spec spec tests specs e2e cypress bench benchmark jest vitest playwright __tests__".split(
    " ",
  )

/** `paths` in which one of the words stands anywhere, in any capitals, between any marks. */
function hostilePaths(count: number): string[] {
  const pick = picker(7)
  const one = (from: readonly string[]) => from[pick(from.length)] ?? ""
  const capitals = (word: string) =>
    [...word].map((letter) => (pick(2) === 0 ? letter : letter.toUpperCase())).join("")
  const filler = () => one(["", "a", "Card", "la", "x9", "my"])
  const mark = () => one(["", ".", "-", "_"])
  const kind = () => one([".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".JS", ".Mjs"])
  const paths = new Set<string>()
  while (paths.size < count) {
    const word = capitals(one(WORDS))
    // As a runner wants them, and with the word somewhere inside.
    const named = one([
      ...[word, `a${one([".", "-", "_"])}${word}`, `${word}${one(["-", "_"])}a`],
      ...[`${filler()}${mark()}${word}${mark()}${filler()}`, `${filler()}${word}${filler()}`],
    ])
    const file = pick(3) === 0 ? `${named}/${filler() || "b"}${kind()}` : `${named}${kind()}`
    // A name that begins with a dot, or ends its folder with one, never travels.
    if (!/(^|\/)\.|\.\//.test(file)) paths.add(pick(4) === 0 ? `Sub/${file}` : file)
  }
  return [...paths]
}

test("no word of a test runner survives, in any capitals and at any place", async () => {
  const w = await world()
  const paths = hostilePaths(400)
  // They are hostile: many are what one of the runners looks for as they are.
  const everyone = Object.values(RUNNERS).flat()
  const taken = paths.filter((path) => takes(everyone, path.toLowerCase()))
  expect(taken.length).toBeGreaterThan(50)
  for (const path of paths) {
    const name = travelName(path) ?? ""
    expect([path, /test|spec|e2e|cypress|bench|jest|playwright/i.test(name)]).toEqual([path, false])
    expect([path, takes(everyone, name.toLowerCase())]).toEqual([path, false])
    expect([path, name.split("/").at(-1)]).toEqual([path, name.split("/").at(-1)?.toLowerCase()])
  }

  // And the runners themselves, over all of them as they are stored.
  const ran = join(w.root, "ran.txt")
  const script = `require("node:fs").appendFileSync(${JSON.stringify(ran)}, __filename + "\\n")`
  const unique = [...new Map(paths.map((path) => [path.toLowerCase(), path])).values()]
  const files = [
    textFile("index.html", loads(...unique)),
    ...unique.map((path) => textFile(path, script)),
  ]
  const bundle = made({ shape: "folder", title: "tEsT sPeCs", files })
  const read = unwrap(await readShared(withBlock(page("x"), writeBundle(bundle) ?? ""))).bundle
  // `jest-a.js` and the like are a tool's own and stay out; all others came, under other names.
  const out = unique.filter((path) => travelName(path) === null)
  expect(out.length).toBeLessThan(40)
  expect(read?.omitted).toEqual(out)
  expect(read?.files.length).toBe(files.length - out.length)
  await opened(w, read)
  expect(await runners(w, ran)).toBe("")
  const planted = join(w.cwd, "docs/artifacts/a.teSt.js".toLowerCase())
  await writeFile(planted, script)
  expect(await runners(w, ran)).toContain("a.test.js")
}, 120_000)

test("a word that only appears once another is replaced goes as well", () => {
  for (const name of ["testest", "tEsTEsT", "a.partest", "testestest", "spspecec", "tetestst"])
    expect([name, /test|spec/i.test(neutralName(name))]).toEqual([name, false])
  expect(travelName("a/testest.js")).toBe("a/parpart.js")
})

test("a script in capitals travels in small letters, and the page finds it", () => {
  const { files, left } = travelling({
    "index.html": '<script type="module" src="App/Main.JS"></script><img src="App/Logo.PNG">',
    "App/Main.JS": 'import "./Cards.jsx"',
    "App/Cards.jsx": "1",
    "App/Logo.PNG": "x",
  })
  expect(left).toEqual([])
  expect(names(files)).toEqual(["App/Logo.PNG", "App/cards.jsx", "App/main.js", "index.html"])
  expect(textOf(files[0] ?? textFile("", ""))).toContain('src="App/main.js"')
  expect(textOf(files[1] ?? textFile("", ""))).toBe('import "./cards.jsx"')
})

test("a page whose own name says test keeps its links, notes and comments under the new one", async () => {
  const files = [
    textFile("test.html", page('Tide<a href="test.html#top">Up</a><a href="low.html">Low</a>')),
    textFile("low.html", page('Low<a href="test.html">Back</a>')),
  ]
  const comments = [{ remark: "Six?", page: "test.html" }]
  const bundle = made({ shape: "folder", entry: "test.html", files, comments })
  const came = unwrap(await readShared(withBlock(page("x"), writeBundle(bundle) ?? ""))).bundle
  expect(came).toMatchObject({ entry: "part.html", comments: [{ page: "part.html" }] })
  expect(came?.files.map((file) => file.path)).toEqual(["part.html", "low.html"])
  expect(textOf(came?.files[0] ?? textFile("", ""))).toContain('href="part.html#top"')
  expect(textOf(came?.files[1] ?? textFile("", ""))).toContain('href="part.html"')
})

test("a folder that is here keeps its name; one a test runner looks into gets its next version beside it", async () => {
  const w = await world()
  const first = made({ shape: "folder", files: [textFile("index.html", page("one"))] })
  const { file } = await opened(w, first)
  // As an earlier beta named it.
  const [now, then] = ["shared-tide", "tests"].map((name) => join(w.cwd, "docs/artifacts", name))
  await rename(now ?? "", then ?? "")
  const records = join(projectRuntimeDir(w.ctx, w.repo.id), "sharing.json")
  await writeFile(
    records,
    (await readFile(records, "utf8")).replace("project:shared-tide", "project:tests"),
  )
  const next = later(first, { files: [textFile("index.html", page("two"))] })
  const done = await opened(w, next, { artifact: file.replace("shared-tide", "tests") })
  expect(done).toMatchObject({
    ...{ file: "docs/artifacts/shared-tide/index.html", replaced: false },
    beside: { name: "tests", file: "docs/artifacts/tests/index.html" },
  })
  expect(await readFile(join(then ?? "", "index.html"), "utf8")).toBe(page("one"))
  expect(await readFile(join(now ?? "", "index.html"), "utf8")).toBe(page("two"))
  const record = (await sharedPages(w.ctx, w.repo.id)).find(
    ({ page: at }) => at === "project:shared-tide",
  )
  expect(record).toMatchObject({ lineage: { round: 2 }, received: { beside: "tests" } })
  // The one after it goes over the folder of its own.
  const third = later(next, { files: [textFile("index.html", page("three"))] })
  expect(await opened(w, third, { artifact: done.file })).toMatchObject({
    replaced: true,
    file: done.file,
  })
})

test("a file with a tool's name goes nowhere, even where the page loads it", async () => {
  for (const path of TOOLS) expect([path, travelName(path)]).toEqual([path, null])
  const files = [
    textFile("index.html", loads("cards.js", ...TOOLS)),
    textFile("cards.js", "draw()"),
  ]
  const bundle = made({ shape: "folder", files })
  const planted = [...files, ...TOOLS.map((path) => textFile(path, "steal()"))]
  const html = withBlock(page("Cards"), writeBundle({ ...bundle, files: planted }) ?? "")
  const w = await world()
  const under = async (dir: string) =>
    (await readdir(dir, { recursive: true, withFileTypes: true }))
      .filter((each) => each.isFile())
      .map((each) => each.name)

  const read = unwrap(await readShared(html))
  expect(read.bundle?.omitted).toEqual(TOOLS)
  const { file } = await opened(w, read.bundle)
  const next = later(bundle, { files: planted })
  const second = withBlock(page("Cards"), writeBundle(next) ?? "")
  await opened(w, unwrap(await readShared(second)).bundle, { artifact: file })
  const start = unwrap(await readStart(html))
  const { task } = unwrap(await startFromDesign(w.ctx, w.repo, { words: "Build it", start }))
  // The page, its earlier copy and the task.
  for (const dir of [join(w.cwd, "docs/artifacts"), join(task.dir, "artifacts")])
    expect(new Set(await under(dir))).toEqual(new Set(["artifact.json", "cards.js", "index.html"]))
})

test("what the page loads goes with it to the end of the chain, and nothing beside it", () => {
  const { files, left, computed } = travelling({
    "index.html": `<link rel="stylesheet" href="look/a.css?v=2"><script type="module">import { draw } from "./app/draw.js"</script><a href="more/deep.html">More</a><!-- <script src="old.js"></script> -->`,
    "look/a.css": `@import "b.css"; h1 { background: url(back.svg) }`,
    "look/b.css": "h2 { color: teal }",
    "app/draw.js": `import tides from "../data/tides.json"; export const draw = () => import("./late.js")`,
    "app/late.js": `new Worker("app/work.js")`,
    "app/work.js": "1",
    "data/tides.json": "[]",
    "more/deep.html": `<script src="deep.js"></script>`,
    "more/deep.js": "1",
    ...{ "second.html": "<h1>Second</h1>", "look/unused.png": "x" },
    ...{ "old.js": "1", "build.ts": "1", "notes.json": "{}", "look/unused.css": "" },
  })
  expect(left).toEqual(["old.js", "build.ts", "notes.json", "look/unused.css"])
  expect(names(files)).toHaveLength(11)
  expect(computed).toEqual([])
})

test("a page that puts a name together says that something may be missing", () => {
  const files = { "index.html": "<script src='a.js'></script>", "a.js": "import(name)" }
  expect(travelling(files).computed).toEqual([])
  expect(travelling({ ...files, "b.js": "1" })).toMatchObject({
    computed: ["a.js"],
    left: ["b.js"],
  })
})

test("a file with letters of another alphabet travels under a plain name the page knows", () => {
  const { files } = travelling({
    "index.html": `<link href="stil/größe.css" rel="stylesheet"><img src="bilder/Flut%201.png#x" srcset="bilder/Flut%201.png 1x, bilder/Flut-1.png 2x">`,
    "stil/größe.css": "h1 { background: url('../bilder/Flut 1.png') }",
    "bilder/Flut 1.png": "one",
    "bilder/Flut-1.png": "two",
  })
  expect(names(files)).toEqual([
    ...["bilder/Flut-1-2.png", "bilder/Flut-1.png", "index.html", "stil/grosse.css"],
  ])
  const text = (path: string) =>
    textOf(files.find((file) => file.path === path) ?? textFile("", ""))
  expect(text("index.html")).toContain('href="stil/grosse.css"')
  expect(text("index.html")).toContain('src="bilder/Flut-1-2.png#x"')
  expect(text("index.html")).toContain('srcset="bilder/Flut-1-2.png 1x, bilder/Flut-1.png 2x"')
  expect(text("stil/grosse.css")).toContain("url('../bilder/Flut-1-2.png')")
})

test("a folder is sent by the same rule", async () => {
  const w = await world()
  const dir = join(w.cwd, "docs/artifacts/cards")
  await mkdir(dir, { recursive: true })
  const mine = {
    "index.html": loads("a.js", "a.test.js", "vite.config.js"),
    ...{ "a.js": "fetch(url)", "a.test.js": "1", "vite.config.js": "1" },
  }
  for (const [path, text] of Object.entries({ ...mine, "build.ts": "1" }))
    await writeFile(join(dir, path), text)
  const target = unwrap(
    await targetOfFile(w.ctx, "project", w.repo.id, "docs/artifacts/cards/index.html"),
  )
  if (!("artifact" in target)) throw new Error("No artifact")
  const gathered = unwrap(await gatherArtifact(w.ctx, target.artifact, []))
  expect(names(gathered.files)).toEqual(["a.js", "a.part.js", "index.html"])
  const computed = "what a.js loads by a name it puts together itself"
  expect(gathered.stays?.toSorted()).toEqual(["vite.config.js", "build.ts", computed].toSorted())
  expect(gathered.omitted).toEqual(["2 files the page does not load", computed])
  expect(await readFile(join(dir, "a.test.js"), "utf8")).toBe("1")
})
