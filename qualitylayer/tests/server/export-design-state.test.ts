import { expect, test } from "bun:test"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runCanvas } from "../../src/core/artifact/canvas.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { withBridge } from "../../src/server/artifact-bridge.ts"
import { keepSelection } from "../../src/server/canvas-selection.ts"
import { exportFile } from "../../src/server/export-files.ts"
import { renderArtifacts } from "../../src/server/render.ts"
import { findChrome } from "../helpers/chrome.ts"

test.skipIf(findChrome() === null)(
  "a PNG of the viewer's page shows the selected state, not its default",
  async () => {
    const html = `<!doctype html><title>Route</title><body><div style="width:400px"><div data-ql-state="Ready"><h2>Ready now</h2></div><div data-ql-state="Failed"><h2>Offline</h2><button>Retry</button></div></div></body>`
    const png = async (source: string, state: string) => {
      const result = await exportFile(realCtx(), {
        format: "png",
        title: "Route",
        name: "route",
        pages: [{ html: source, width: 640, title: "Route", state }],
      })
      if (!result.ok) throw Error(result.error.message)
      return result.data.base64
    }
    // The App hands over the page as it shows it, with its bridge; the picture must still be Failed.
    const failed = await png(withBridge(html), "Failed")
    expect(failed).toBe(await png(html, "Failed"))
    expect(failed).not.toBe(await png(html, "Ready"))
  },
  60_000,
)

const STATES = `<!doctype html><title>Route</title><body><h1>Route</h1><div data-ql-state="Ready" hidden>Ready now</div><div data-ql-state="Failed"><section id="retry">Offline</section></div></body>`

test("every page of an export shows the state the viewer opens on, the first declared", async () => {
  const result = await exportFile(realCtx(), {
    format: "html",
    title: "Route",
    name: "route",
    pages: [
      { html: STATES, width: 640, title: "One" },
      { html: STATES, width: 640, title: "Two", section: "retry" },
    ],
  })
  if (!result.ok) throw Error(result.error.message)
  const output = Buffer.from(result.data.base64, "base64").toString()
  expect(output.match(/Ready now/g)).toHaveLength(1)
  expect(output.match(/Offline/g)).toHaveLength(1)
})

test.skipIf(findChrome() === null)(
  "a picture with no state asked for shows one: the section's own, else the page's first",
  async () => {
    const spec = { width: 640, theme: "light" as const }
    const [none, ready, failed, part] = await renderArtifacts(findChrome() ?? "", [
      { html: STATES, spec },
      { html: STATES, spec: { ...spec, state: "Ready" } },
      { html: STATES, spec: { ...spec, state: "Failed" } },
      { html: STATES, spec: { ...spec, section: "retry" } },
    ])
    expect(none).toEqual(ready)
    expect(none).not.toEqual(failed)
    expect(part).toBeInstanceOf(Uint8Array)
  },
  60_000,
)

test.skipIf(findChrome() === null)(
  "a selection frozen for a Plan holds the state and theme the person saw",
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "ql-frozen-")))
    try {
      const ctx = realCtx({
        env: { ...process.env, HOME: root, QUALITYLAYER_HOME: join(root, ".qualitylayer") },
        cwd: root,
      })
      await ctx.git.run(root, ["init", "-q"])
      const home = { scope: "project" as const, root, repoId: "route-0123456789ab" }
      const file = "docs/artifacts/route.html"
      await Bun.write(join(root, file), STATES.replace("<!doctype html>", "<!doctype html><html>"))
      await registerProject(ctx, {
        id: home.repoId,
        name: "route",
        root,
        commonDir: join(root, ".git"),
      } as never)
      const doc = await runCanvas(ctx, home, file)
      if (!doc.ok) throw Error(doc.error.message)
      const kept = await keepSelection(ctx, home, home.repoId, file, {
        frame: "main",
        expected: doc.data.revision,
        revision: doc.data.sourceRevision,
        state: "Failed",
        theme: "dark",
        evidence: [],
      })
      if (!kept.ok) throw Error(kept.error.message)
      const frozen = await Bun.file(join(root, kept.data.file)).text()
      expect(frozen).toContain("&quot;state&quot;:&quot;Failed&quot;")
      expect(frozen).toContain("&quot;theme&quot;:&quot;dark&quot;")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
  60_000,
)

test("a static section's default state matches its normalized name", async () => {
  const html = `<!doctype html><title>List</title><body><section id="list"><div data-ql-state="Has   items">Three items</div><div data-ql-state="Empty" hidden>Nothing yet</div></section></body>`
  const result = await exportFile(realCtx(), {
    format: "html",
    title: "List",
    name: "list",
    pages: [{ html, width: 640, title: "List", section: "list" }],
  })
  if (!result.ok) throw Error(result.error.message)
  const output = Buffer.from(result.data.base64, "base64").toString()
  expect(output).toContain("Three items")
  expect(output).not.toContain("Nothing yet")
})
