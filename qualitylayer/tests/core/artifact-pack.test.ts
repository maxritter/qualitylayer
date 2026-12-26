// The packer: a folder artifact becomes one self-contained page. Each case builds on the fixture
// folder (tests/fixtures/artifacts/two-pages) or on a small folder of its own in a temp directory.

import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  ARTIFACT_FILE_MAX_BYTES,
  ARTIFACT_FOLDER_MAX_FILES,
  ARTIFACT_PACK_CACHE_ENTRIES,
  ARTIFACT_PACK_CACHE_MAX_BYTES,
  ARTIFACT_PACKED_MAX_BYTES,
} from "../../src/core/artifact/format.ts"
import {
  clearPackCache,
  packArtifactPage,
  packCacheSize,
  packedPage,
  STORAGE_STAND_IN,
  scriptText,
  stampFolder,
} from "../../src/core/artifact/pack.ts"
import { ARTIFACT_SOURCE_MAX_BYTES } from "../../src/core/home-caps.ts"
import { reactRuntime } from "../../src/server/react-runtime.ts"

const FIXTURE = join(import.meta.dir, "..", "fixtures", "artifacts", "two-pages")
const RUNTIME = "/*REACT-RUNTIME*/ globalThis.React = { price: '$&' };"

const made: string[] = []
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "ql-pack-"))
  made.push(dir)
  return dir
}
/** A folder artifact in a temp directory: `files` are written under `<root>/artifact`, which is the folder. */
function folder(files: Record<string, string | Buffer>): { root: string; dir: string } {
  const root = temp()
  const dir = join(root, "artifact")
  mkdirSync(dir)
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true })
    writeFileSync(join(dir, name), content)
  }
  return { root, dir }
}
const fakeRuntime = () => Promise.resolve(RUNTIME)
const must = async (dir: string, page: string, runtime = fakeRuntime) => {
  const packed = await packArtifactPage(dir, page, runtime)
  if (!packed.ok) throw new Error(packed.error.message)
  return packed.data
}

/** The page read by an HTML parser: every script ends where its tag does, and the markup after them is seen. */
async function expectParsesToTheEnd(html: string): Promise<void> {
  let scripts = 0
  const ids: string[] = []
  await new HTMLRewriter()
    .on("script", { element: () => void scripts++ })
    .on("a[id]", { element: (el) => void ids.push(el.getAttribute("id") ?? "") })
    .transform(new Response(html))
    .text()
  expect(scripts).toBe(html.match(/<\/script>/g)?.length ?? 0)
  expect(ids).toContain("to-docs")
}

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => clearPackCache())

describe("the fixture folder, packed", () => {
  test("stylesheets and scripts are inlined, the network is dropped, the JSX is transpiled", async () => {
    const packed = await must(FIXTURE, "index.html")
    const html = packed.html
    expect(html).toContain("<style>")
    expect(html).toContain("@font-face")
    expect(html).not.toContain('href="style.css"')
    expect(html).not.toContain("unpkg")
    expect(html).not.toContain("cdn.example.com")
    expect(packed.dropped.sort()).toEqual([
      "https://cdn.example.com/network.css",
      "https://unpkg.com/react@18/umd/react.development.js",
    ])
    expect(html).not.toMatch(/<script[^>]*\ssrc=/)
    expect(html).not.toContain("text/babel")
    expect(html).toContain('React.createElement("button"')
    expect(html).toContain("React.Fragment")
    expect(html).not.toContain("<Counter")
    // The Babel-style script runs after the page is parsed: it comes after the markup it uses.
    expect(html.indexOf("React.createElement(Counter")).toBeGreaterThan(html.indexOf('id="root"'))
    expect(packed.files).toEqual(["app.jsx", "dot.png", "legacy.js", "style.css", "tiny.woff2"])
  })

  test("fonts and pictures become data: URLs with the bytes intact", async () => {
    const html = (await must(FIXTURE, "index.html")).html
    const font = readFileSync(join(FIXTURE, "tiny.woff2")).toString("base64")
    const dot = readFileSync(join(FIXTURE, "dot.png")).toString("base64")
    expect(html).toContain(`url("data:font/woff2;base64,${font}")`)
    expect(html).toContain(`src="data:image/png;base64,${dot}"`)
    expect(html).not.toContain('src="dot.png"')
  })

  test("</script is escaped in every inlined script, so the page parses to the end", async () => {
    const html = (await must(FIXTURE, "index.html")).html
    expect(html).toContain('window.legacyMarker = "<script><\\/script><\\!--"')
    await expectParsesToTheEnd(html)
    expect(scriptText("a</SCRIPT>b")).toBe("a<\\/SCRIPT>b")
    expect(scriptText("x<!--y")).toBe("x<!--y")
    expect(scriptText("x<!--<script>")).toBe("x<\\!--<script>")
  })

  test("a reference that leaves the folder is left out, named in a comment, and never read", async () => {
    const root = temp()
    const dir = join(root, "artifact")
    cpSync(FIXTURE, dir, { recursive: true })
    writeFileSync(join(root, "outside.js"), "window.SECRET = 'outside-script'")
    writeFileSync(join(root, "outside.png"), "outside-picture")
    const packed = await must(dir, "index.html")
    expect(packed.html).toContain('<!-- ql:pack left out "../outside.js"')
    expect(packed.html).toContain("outside the artifact&#39;s folder".replace("&#39;", "'"))
    expect(packed.html).not.toContain("outside-script")
    expect(packed.html).not.toContain(Buffer.from("outside-picture").toString("base64"))
    expect(packed.html).toContain('url("")/* left out "../outside.png"')
    expect(packed.left.map((l) => l.split(":")[0]).sort()).toEqual([
      "../outside.js",
      "../outside.png",
    ])
    expect(packed.files).not.toContain("../outside.js")
  })

  test("React and ReactDOM go in first, as globals, only when a script needs them", async () => {
    const withReact = await must(FIXTURE, "index.html")
    expect(withReact.usesReact).toBe(true)
    // A function replacer keeps `$&` as it is; a string replacement would have rewritten it.
    expect(withReact.html).toContain("globalThis.React = { price: '$&' };")
    expect(withReact.html.indexOf("REACT-RUNTIME")).toBeLessThan(
      withReact.html.indexOf("window.legacyMarker"),
    )
    const without = await must(FIXTURE, "settings.html")
    expect(without.usesReact).toBe(false)
    expect(without.html).not.toContain("REACT-RUNTIME")
  })

  test("the storage stand-in and UTF-8 come before everything the page says", async () => {
    for (const page of ["index.html", "settings.html"]) {
      const html = (await must(FIXTURE, page)).html
      expect(html.startsWith("<!doctype html><script data-ql>(function () {")).toBe(true)
      expect(html.indexOf("localStorage")).toBeLessThan(html.indexOf("<title>"))
    }
    // A page without a charset gets one; the one it names is kept as it is.
    const plain = folder({ "index.html": "<!doctype html><title>x</title><p>é</p>" })
    expect((await must(plain.dir, "index.html")).html).toStartWith(
      '<!doctype html><meta charset="utf-8"><script data-ql>',
    )
    expect(STORAGE_STAND_IN).toContain("sessionStorage")
  })

  test("the real React runtime builds once and carries ReactDOM's createRoot", async () => {
    const runtime = await reactRuntime()
    expect(runtime.length).toBeGreaterThan(100_000)
    expect(runtime).toContain("createRoot")
    expect(await reactRuntime()).toBe(runtime)
    const packed = await must(FIXTURE, "index.html", reactRuntime)
    // The runtime holds the literal "<script></script>" of React DOM; the page still parses to its end.
    await expectParsesToTheEnd(packed.html)
  })
})

describe("the page and what it may name", () => {
  test("a page name is a plain .html file at the top of the folder", async () => {
    const f = folder({ "index.html": "<p>x</p>" })
    for (const page of [
      "../x.html",
      "sub/x.html",
      "x.txt",
      "/etc/passwd",
      "",
      ".html",
      "a b.html",
    ]) {
      const packed = await packArtifactPage(f.dir, page, fakeRuntime)
      expect(packed.ok, page).toBe(false)
    }
    const missing = await packArtifactPage(f.dir, "gone.html", fakeRuntime)
    expect(missing.ok).toBe(false)
  })

  test("a page that is a link out of the folder is refused", async () => {
    const f = folder({ "index.html": "<p>x</p>" })
    writeFileSync(join(f.root, "secret.html"), "<p>SECRET</p>")
    symlinkSync(join(f.root, "secret.html"), join(f.dir, "linked.html"))
    const packed = await packArtifactPage(f.dir, "linked.html", fakeRuntime)
    expect(packed.ok).toBe(false)
    expect(JSON.stringify(packed)).not.toContain("SECRET")
  })

  test("a picture that is a link out of the folder is left out; a link inside is followed", async () => {
    const f = folder({
      "index.html": '<img src="out.png"><img src="in.png">',
      "real.png": "inside-bytes",
    })
    writeFileSync(join(f.root, "target.png"), "outside-bytes")
    symlinkSync(join(f.root, "target.png"), join(f.dir, "out.png"))
    symlinkSync(join(f.dir, "real.png"), join(f.dir, "in.png"))
    const packed = await must(f.dir, "index.html")
    expect(packed.html).not.toContain(Buffer.from("outside-bytes").toString("base64"))
    expect(packed.html).toContain('left out "out.png": a link out of the artifact\'s folder')
    expect(packed.html).toContain(Buffer.from("inside-bytes").toString("base64"))
  })

  test("absolute paths and unknown schemes are left out, a missing file is named", async () => {
    const f = folder({
      "index.html":
        '<link rel="stylesheet" href="/etc/hosts"><script src="file:///etc/passwd"></script><script src="gone.js"></script>',
    })
    const packed = await must(f.dir, "index.html")
    expect(packed.left).toHaveLength(3)
    expect(packed.html).toContain('left out "/etc/hosts"')
    expect(packed.html).toContain('left out "gone.js": no such file')
  })

  test("@import is inlined, nested url() reads from the sheet's own folder", async () => {
    const f = folder({
      "index.html": '<link rel="stylesheet" href="css/main.css">',
      "css/main.css": '@import "base.css"; .a { background: url(img/dot.png) }',
      "css/base.css": ".base { color: red }",
      "css/img/dot.png": "pixel",
    })
    const html = (await must(f.dir, "index.html")).html
    expect(html).toContain(".base { color: red }")
    expect(html).toContain(
      `url("data:image/png;base64,${Buffer.from("pixel").toString("base64")}")`,
    )
  })

  test("empty CSS URLs stay intact and malformed whitespace-heavy URLs finish promptly", async () => {
    const css = `@import url( \t ) screen; .empty { background: url( \t ) }\n@import url(${" ".repeat(50_000)};\n.bad { background: url(${" ".repeat(50_000)}; }`
    const f = folder({
      "index.html": '<link rel="stylesheet" href="style.css">',
      "style.css": css,
    })
    const packed = await must(f.dir, "index.html")
    expect(packed.html).toContain(css)
    expect(packed.left).toEqual([])
  })

  test("malformed nested CSS URL openers do not rescan each remaining suffix", async () => {
    const nested = "url(a".repeat(10_000)
    const css = `@import ${nested};\n.bad { background: ${nested}; }`
    const f = folder({
      "index.html": '<link rel="stylesheet" href="style.css">',
      "style.css": css,
    })
    const packed = await must(f.dir, "index.html")
    expect(packed.html).toContain(css)
    expect(packed.left).toEqual([])
  })

  test("quoted CSS imports and image names may contain parentheses", async () => {
    const f = folder({
      "index.html": '<link rel="stylesheet" href="css/main.css">',
      "css/main.css": `@import "base(1).css"; @import url('extra(2).css'); .a { background: url("img/dot(3).png") }`,
      "css/base(1).css": ".base { color: red }",
      "css/extra(2).css": ".extra { color: blue }",
      "css/img/dot(3).png": "pixel",
    })
    const packed = await must(f.dir, "index.html")
    expect(packed.html).toContain(".base { color: red }")
    expect(packed.html).toContain(".extra { color: blue }")
    expect(packed.html).toContain(
      `url("data:image/png;base64,${Buffer.from("pixel").toString("base64")}")`,
    )
    expect(packed.left).toEqual([])
  })

  test("a script that does not parse is left out with its reason, the rest of the page packs", async () => {
    const f = folder({
      "index.html": '<p id="rest">rest</p><script type="text/babel" src="bad.jsx"></script>',
      "bad.jsx": "const = <div>",
    })
    const packed = await must(f.dir, "index.html")
    expect(packed.html).toContain('id="rest"')
    expect(packed.left[0]).toStartWith("bad.jsx:")
  })

  test("TypeScript files are transpiled, classic ones in place", async () => {
    const f = folder({
      "index.html": '<script src="a.ts"></script><p>after</p>',
      "a.ts": "const n: number = 1; window.n = n",
    })
    const html = (await must(f.dir, "index.html")).html
    expect(html).toContain("const n = 1")
    expect(html).not.toContain(": number")
    expect(html.indexOf("window.n = n")).toBeLessThan(html.indexOf("<p>after</p>"))
  })

  test("HTML comments are left alone and a data: address is kept", async () => {
    const f = folder({
      "index.html":
        '<!-- <script src="gone.js"></script> --><img src="data:image/gif;base64,R0lGOD">',
    })
    const packed = await must(f.dir, "index.html")
    expect(packed.left).toEqual([])
    expect(packed.html).toContain('<!-- <script src="gone.js"></script> -->')
    expect(packed.html).toContain('src="data:image/gif;base64,R0lGOD"')
  })
})

describe("ES modules between the artifact's files", () => {
  test("imports are bundled into one script that runs after the page", async () => {
    const f = folder({
      "index.html": '<div id="r"></div><script type="module" src="main.js"></script>',
      "main.js":
        'import { greet } from "./lib/greet.js"\nimport data from "./data.json"\nwindow.out = greet(data.name)',
      "lib/greet.js": "export const greet = (n) => 'hello ' + n",
      "data.json": '{"name":"world"}',
    })
    const packed = await must(f.dir, "index.html")
    expect(packed.html).not.toContain("import ")
    expect(packed.html).toContain("hello ")
    expect(packed.html.indexOf("hello ")).toBeGreaterThan(packed.html.indexOf('id="r"'))
    expect(packed.files).toEqual(["data.json", "lib/greet.js", "main.js"])
    const script = packed.html.match(/<script>([\s\S]*?)<\/script>/g)?.at(-1) ?? ""
    const window: Record<string, unknown> = {}
    new Function("window", script.replace(/^<script>|<\/script>$/g, ""))(window)
    expect(window.out).toBe("hello world")
  })

  test("react imports read the page's own globals and bring the runtime", async () => {
    const f = folder({
      "index.html":
        '<script type="module">import { useState } from "react"; window.hook = useState</script>',
    })
    const packed = await must(f.dir, "index.html")
    expect(packed.usesReact).toBe(true)
    expect(packed.html).toContain("REACT-RUNTIME")
  })

  test("an import that leaves the folder, or names a package, is left out and never read", async () => {
    const f = folder({
      "index.html":
        '<script type="module" src="main.js"></script><script type="module" src="pkg.js"></script>',
      "main.js": 'import "../secret.js"',
      "pkg.js": 'import "lodash"',
    })
    writeFileSync(join(f.root, "secret.js"), "window.SECRET = 'module-secret'")
    const packed = await must(f.dir, "index.html")
    expect(packed.html).not.toContain("module-secret")
    expect(packed.left).toHaveLength(2)
    expect(packed.left[0]).toStartWith("main.js:")
  })
})

describe("the cache", () => {
  test("seven unchanged Plan pages stay warm and a shared dependency invalidates every page", async () => {
    const pages = Array.from({ length: 7 }, (_, index) => `page-${index}.html`)
    const f = folder({
      "shared.css": "body{color:red}",
      ...Object.fromEntries(
        pages.map((page) => [
          page,
          '<link rel="stylesheet" href="shared.css"><script type="text/babel">const item = <i/>;</script>',
        ]),
      ),
    })
    let built = 0
    const runtime = async () => {
      built++
      return RUNTIME
    }
    const first = await Promise.all(pages.map((page) => packedPage(f.dir, page, runtime)))
    for (const [index, page] of pages.entries()) {
      const again = await packedPage(f.dir, page, runtime)
      const previous = first[index]
      expect(again.ok && previous?.ok && again.data === previous.data).toBe(true)
    }
    expect(built).toBe(7)
    writeFileSync(join(f.dir, "shared.css"), "body{color:blue}")
    for (const [index, page] of pages.entries()) {
      const changed = await packedPage(f.dir, page, runtime)
      const previous = first[index]
      expect(changed.ok && previous?.ok && changed.data !== previous.data).toBe(true)
      expect(changed.ok && changed.data.html.includes("body{color:blue}")).toBe(true)
    }
    expect(built).toBe(14)
  })

  test("the 40 MiB byte budget evicts before the page-entry limit", async () => {
    expect(ARTIFACT_PACK_CACHE_MAX_BYTES).toBe(40 * 1024 * 1024)
    const pages = Array.from({ length: 4 }, (_, index) => `page-${index}.html`)
    const f = folder(
      Object.fromEntries(
        pages.map((page) => [page, '<script type="text/babel">const item = <i/>;</script>']),
      ),
    )
    const largeRuntime = `/*${"x".repeat(11 * 1024 * 1024)}*/`
    const runtime = async () => largeRuntime
    const first = []
    for (const page of pages) first.push(await packedPage(f.dir, page, runtime))
    expect(packCacheSize()).toBe(3)
    expect(packCacheSize()).toBeLessThan(ARTIFACT_PACK_CACHE_ENTRIES)
    const newest = await packedPage(f.dir, pages[3] as string, runtime)
    expect(newest.ok && first[3]?.ok && newest.data === first[3].data).toBe(true)
    const oldest = await packedPage(f.dir, pages[0] as string, runtime)
    expect(oldest.ok && first[0]?.ok && oldest.data !== first[0].data).toBe(true)
    expect(packCacheSize()).toBe(3)
  })

  test("a second request is served from memory; a changed file packs again", async () => {
    let built = 0
    const counting = () => {
      built++
      return Promise.resolve(RUNTIME)
    }
    const f = folder({
      "index.html": '<script type="text/babel">const a = <i/></script>',
      "extra.css": "a{}",
    })
    const first = await packedPage(f.dir, "index.html", counting)
    const second = await packedPage(f.dir, "index.html", counting)
    expect(first.ok && second.ok && first.data === second.data).toBe(true)
    expect(built).toBe(1)
    // A file's size changes: the stamp differs.
    writeFileSync(join(f.dir, "extra.css"), "a{color:red}")
    const third = await packedPage(f.dir, "index.html", counting)
    expect(third.ok && third.data !== (first.ok ? first.data : null)).toBe(true)
    expect(built).toBe(2)
    // Only its time changes.
    utimesSync(join(f.dir, "extra.css"), new Date(2020, 1, 1), new Date(2020, 1, 1))
    await packedPage(f.dir, "index.html", counting)
    expect(built).toBe(3)
    // A new file in the folder counts too, and each page has its own entry.
    writeFileSync(join(f.dir, "more.js"), "1")
    await packedPage(f.dir, "index.html", counting)
    expect(built).toBe(4)
    writeFileSync(join(f.dir, "second.html"), "<p>two</p>")
    await packedPage(f.dir, "second.html", counting)
    expect(packCacheSize()).toBe(2)
  })

  test("only a few pages are kept, the oldest first", async () => {
    const f = folder({ "index.html": "<p>0</p>" })
    for (let n = 1; n <= ARTIFACT_PACK_CACHE_ENTRIES + 3; n++)
      writeFileSync(join(f.dir, `p${n}.html`), `<p>${n}</p>`)
    for (let n = 1; n <= ARTIFACT_PACK_CACHE_ENTRIES + 3; n++)
      expect((await packedPage(f.dir, `p${n}.html`, fakeRuntime)).ok).toBe(true)
    expect(packCacheSize()).toBe(ARTIFACT_PACK_CACHE_ENTRIES)
  })

  test("a failed pack is not kept", async () => {
    const f = folder({ "index.html": "<p>x</p>" })
    expect((await packedPage(f.dir, "nope.html", fakeRuntime)).ok).toBe(false)
    expect(packCacheSize()).toBe(0)
  })
})

describe("the caps", () => {
  test("the per-file cap is today's source cap", () => {
    expect(ARTIFACT_FILE_MAX_BYTES).toBe(ARTIFACT_SOURCE_MAX_BYTES)
  })

  test("too many files in the folder", async () => {
    const f = folder({ "index.html": "<p>x</p>" })
    mkdirSync(join(f.dir, "many"))
    for (let n = 0; n <= ARTIFACT_FOLDER_MAX_FILES; n++)
      writeFileSync(join(f.dir, "many", `f${n}.txt`), "x")
    const stamped = await stampFolder(f.dir)
    expect(stamped.ok).toBe(false)
    expect((await packedPage(f.dir, "index.html", fakeRuntime)).ok).toBe(false)
    expect(packCacheSize()).toBe(0)
  })

  test("a file over the per-file cap is left out, the page over it is refused", async () => {
    const big = Buffer.alloc(ARTIFACT_FILE_MAX_BYTES + 1, 1)
    const f = folder({ "index.html": '<img src="big.png">', "big.png": big })
    const packed = await must(f.dir, "index.html")
    expect(packed.html).toContain('left out "big.png": more than 10 MiB')
    expect(packed.files).toEqual([])
    const page = folder({ "index.html": Buffer.alloc(ARTIFACT_FILE_MAX_BYTES + 1, 32) })
    const refused = await packArtifactPage(page.dir, "index.html", fakeRuntime)
    expect(refused.ok).toBe(false)
  })

  test("the packed page over its cap is refused, and pictures past the read budget are left out", async () => {
    const picture = Buffer.alloc(1_900_000, 7)
    const names = Array.from({ length: 7 }, (_, n) => `p${n}.png`)
    const f = folder({
      "index.html": names.map((n) => `<img src="${n}">`).join(""),
      ...Object.fromEntries(names.map((n) => [n, picture])),
    })
    const refused = await packArtifactPage(f.dir, "index.html", fakeRuntime)
    expect(refused.ok).toBe(false)
    expect(JSON.stringify(refused)).toContain(`${ARTIFACT_PACKED_MAX_BYTES / 1024 / 1024} MiB`)
    const nine = Array.from({ length: 9 }, (_, n) => `q${n}.png`)
    const g = folder({
      "index.html": nine.map((n) => `<img src="${n}">`).join(""),
      ...Object.fromEntries(nine.map((n) => [n, picture])),
    })
    const left = await packArtifactPage(g.dir, "index.html", fakeRuntime)
    // 8 pictures of 1.9 MB are 15.2 MB read; the ninth would pass 16 MiB read, and the page is refused or the ninth left out.
    if (left.ok) expect(left.data.left.length).toBeGreaterThan(0)
  })
})
