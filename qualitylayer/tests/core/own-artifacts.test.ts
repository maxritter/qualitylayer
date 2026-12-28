// QualityLayer's own lasting artifacts: the App Model and the Workflow page, registered in
// `.qualitylayer/artifacts/` with `source` pointing at the folders they have always lived in, each with a
// plain `index.html` entry. They read through the guard, pack into one page with React from the program
// and nothing from the network. The optional browser checks use the same local source and policy.

import { afterAll, beforeAll, expect, test } from "bun:test"
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { serveAppModels } from "../../artifacts/app/serve.ts"
import { readLasting } from "../../src/core/artifact/lasting.ts"
import { packArtifactPage } from "../../src/core/artifact/pack.ts"

const SOURCE_REPO = join(import.meta.dir, "..", "..", "..")
const APP = join(SOURCE_REPO, "qualitylayer", "artifacts", "app")
const REGISTERED = {
  "app-model": {
    title: "App Model",
    purpose: "Every screen of the App, light and dark, clickable like the real App.",
    source: "qualitylayer/artifacts/app/app-model",
  },
  workflow: {
    title: "Workflow",
    purpose: "A drawn page wherever the person decides, a calm list while agents work.",
    source: "qualitylayer/artifacts/app/workflow",
  },
}

// The registry (`.qualitylayer/artifacts/`) is a local folder the repository ignores: the test
// registers both models in a temporary repository around a copy of their source, as a project would.
let REPO = ""
beforeAll(() => {
  REPO = realpathSync(mkdtempSync(join(tmpdir(), "ql-own-artifacts-")))
  cpSync(APP, join(REPO, "qualitylayer", "artifacts", "app"), { recursive: true })
  for (const [name, config] of Object.entries(REGISTERED)) {
    const dir = join(REPO, ".qualitylayer", "artifacts", name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, "artifact.json"),
      JSON.stringify({ v: 1, entry: "index.html", ...config }),
    )
  }
})
afterAll(() => {
  if (REPO !== "") rmSync(REPO, { recursive: true, force: true })
})
const RUNTIME = async () => "window.React = {}; window.ReactDOM = {}"

test("the App Model and Workflow render local source without a Claude Design reference", async () => {
  for (const [name, title, source] of [
    ["app-model", "App Model", "qualitylayer/artifacts/app/app-model"],
    ["workflow", "Workflow", "qualitylayer/artifacts/app/workflow"],
  ] as const) {
    const read = await readLasting(REPO, name)
    expect(read.ok, name).toBe(true)
    if (!read.ok) return
    expect(read.data.config).toMatchObject({
      title,
      entry: "index.html",
      source,
    })
    expect(read.data.config.claudeDesign).toBeUndefined()
    // Supporting review pages stay in the local App Model, each with its coverage entry
    // (artifacts/app/app-model/coverage.json, checked by `bun run check:models`).
    // A planned page may be listed before another session has drawn it, so the folder is checked
    // against the list, not the list against the folder.
    if (name === "app-model") {
      const coverage = JSON.parse(readFileSync(join(APP, "app-model", "coverage.json"), "utf8"))
      expect(read.data.pages[0]).toBe("index.html")
      expect(read.data.pages.filter((page) => !(page in coverage.pages))).toEqual([])
      for (const [page, entry] of Object.entries(coverage.pages) as [string, { status: string }][])
        if (entry.status === "built") expect(read.data.pages, page).toContain(page)
    } else {
      expect(read.data.pages[0]).toBe("index.html")
      // The stops, the working stages, the Code side and the files; each is listed in its coverage.json.
      expect(read.data.pages).toEqual(
        expect.arrayContaining(["plan.html", "implement.html", "verify.html", "code.html"]),
      )
      const coverage = JSON.parse(readFileSync(join(APP, "workflow", "coverage.json"), "utf8"))
      expect(read.data.pages.filter((page) => !(page in coverage.pages))).toEqual([])
    }
    expect(read.data.dir).toBe(join(REPO, ...source.split("/")))
    expect(read.data.folder).toBe(source)
  }
})

test("each packs into one page: React from the program for the App Model, its files inline, nothing from the network", async () => {
  for (const [name, page, marker] of [
    ["app-model", "index.html", "QLApp"],
    ["app-model", "terminal.html", "QL_TERMINAL_PREVIEW"],
    ["workflow", "index.html", "Agents do the work between"],
    ["workflow", "plan.html", "What the agent is told"],
    ["workflow", "factories.html", "window.FACTORIES"],
  ] as const) {
    const read = await readLasting(REPO, name)
    if (!read.ok) throw new Error(read.error.message)
    const packed = await packArtifactPage(read.data.dir, page, RUNTIME)
    expect(packed.ok, `${name}/${page}`).toBe(true)
    if (!packed.ok) return
    // The App Model draws its pages with React; the Workflow's are static, with pictures of the App.
    expect(packed.data.usesReact, `${name}/${page}`).toBe(name === "app-model")
    expect(packed.data.dropped, `${name} drops a network script`).toEqual([])
    // The App Model's historical parent-font URLs stay outside the folder; its entry supplies local copies.
    expect(
      packed.data.left.filter((why) => !why.startsWith("../app-model/fonts/")),
      `${name} leaves a reference out`,
    ).toEqual([])
    expect(packed.data.left.length).toBe(0)
    expect((packed.data.html.match(/url\("data:[^"]*woff2/g) ?? []).length).toBeGreaterThanOrEqual(
      2,
    )
    expect(packed.data.html).toContain(marker)
    if (name === "app-model") expect(packed.data.html).toContain("window.React = {}")
    expect(packed.data.html).not.toMatch(/<script[^>]+src=/i)
    expect(packed.data.html).not.toMatch(/<link[^>]+href="https?:/i)
    expect(packed.data.html).not.toContain("unpkg.com")
    expect(packed.data.files.length).toBeGreaterThan(3)
  }
})

test("every page of the Workflow model finds its pictures and scripts, and none is left unused", async () => {
  const read = await readLasting(REPO, "workflow")
  if (!read.ok) throw new Error(read.error.message)
  const used = new Set<string>()
  for (const page of read.data.pages) {
    const packed = await packArtifactPage(read.data.dir, page, RUNTIME)
    if (!packed.ok) throw new Error(packed.error.message)
    expect(packed.data.left, page).toEqual([])
    const html = readFileSync(join(read.data.dir, page), "utf8")
    for (const [name] of html.matchAll(/pictures\/[a-z0-9-]+\.webp/g)) used.add(name)
  }
  const kept = readdirSync(join(read.data.dir, "pictures")).map((name) => `pictures/${name}`)
  expect(kept.filter((name) => !used.has(name))).toEqual([])
})

test("a page that mounts the App's demo packs with it", async () => {
  const read = await readLasting(REPO, "app-model")
  if (!read.ok) throw new Error(read.error.message)
  const packed = await packArtifactPage(read.data.dir, "board.html", RUNTIME)
  if (!packed.ok) throw new Error(packed.error.message)
  // A bundle over the artifact limit is left out, and the page opens empty.
  expect(packed.data.left).toEqual([])
})

test("canonical browser routes pack the current models locally and refuse retired or escaping paths", async () => {
  const server = serveAppModels(0)
  try {
    expect(server.hostname).toBe("127.0.0.1")
    const origin = `http://127.0.0.1:${server.port}`
    for (const [path, marker] of [
      ["/", "QLApp"],
      ["/app-model/index.html", "QLApp"],
      ["/workflow/index.html", "Agents do the work between"],
    ]) {
      const response = await fetch(origin + path)
      expect(response.status, path).toBe(200)
      const html = await response.text()
      expect(html).toContain(marker as string)
      expect(html).toContain("Content-Security-Policy")
      expect(html).toContain("default-src 'none'")
      if (path !== "/workflow/index.html") expect(html).toContain("globalThis.React")
      expect(html).not.toMatch(/<script[^>]+src=/i)
      expect(html).not.toContain("unpkg.com")
      expect(html).not.toContain("@babel/standalone")
    }
    for (const path of [
      "/App%20Model.dc.html",
      "/Workflow.dc.html",
      "/Run%20In%20App%20Draft.dc.html",
      "/check/preview.html",
      "/check/preview-run-here.html",
      "/check/preview-workflow.html",
      "/app-model/%2e%2e%2fREADME.md",
      "/app-model/%5c..%5cREADME.html",
      "/app-model/missing.html",
      "/.git/config",
    ])
      expect((await fetch(origin + path)).status, path).toBe(404)
    expect((await fetch(`${origin}/app-model/index.html`, { method: "POST" })).status).toBe(405)
    const head = await fetch(`${origin}/workflow/index.html`, { method: "HEAD" })
    expect(head.status).toBe(200)
    expect(await head.text()).toBe("")
  } finally {
    server.stop(true)
  }
})

test("the other models' pages are packed over the same local routes, and unknown models and prototype names are refused", async () => {
  const server = serveAppModels(0)
  try {
    const origin = `http://127.0.0.1:${server.port}`
    for (const path of ["/docs/app.html"]) {
      const response = await fetch(origin + path)
      expect(response.status, path).toBe(200)
      expect(await response.text(), path).toContain("Content-Security-Policy")
    }
    for (const path of [
      "/nothing/index.html",
      "/__proto__/index.html",
      "/constructor/index.html",
      "/docs/missing.html",
      "/collaboration-data-model/index.html",
    ])
      expect((await fetch(origin + path)).status, path).toBe(404)
  } finally {
    server.stop(true)
  }
})
