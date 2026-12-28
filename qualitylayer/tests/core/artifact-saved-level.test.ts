import { afterAll, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { guideCmd } from "../../src/cli/commands/artifact-review.ts"
import { settingsCmd } from "../../src/cli/commands/settings.ts"
import { configPath, readConfig } from "../../src/core/config.ts"
import { exportDesignInertHtml } from "../../src/core/design/export-html.ts"
import { readDesignDir } from "../../src/core/design/store.ts"
import { isSketch } from "../../src/core/review-modes.ts"
import saved156 from "../fixtures/config-15.6.0.json" with { type: "json" }
import { memCtx } from "../helpers/memCtx.ts"

const root = await mkdtemp(join(tmpdir(), "ql-saved-level-"))
afterAll(() => rm(root, { recursive: true, force: true }))

/** A drawing whose words say which of its saved looks is on the page. */
const look = (words: string) =>
  `<svg viewBox="0 0 120 40"><text x="12" y="24" font-size="12" fill="currentColor">${words}</text></svg>`

describe("a detail level saved by an earlier version", () => {
  test("the authoring guide leaves no level to choose", () => {
    const guide = guideCmd("authoring")
    const reply = guide.ok ? (guide.data as Record<string, unknown>) : {}
    expect(String(reply.instructions)).toContain("always drawn finished")
    expect(String(reply.instructions)).not.toMatch(/fidelity/i)
  })

  test("in the settings it is ignored and the other settings stay", async () => {
    const { ctx } = memCtx()
    await ctx.fs.mkdir(ctx.home)
    await ctx.fs.writeFile(
      configPath(ctx),
      JSON.stringify({ ...saved156, artifactFidelity: "low", theme: "dark" }),
    )
    const config = await readConfig(ctx)
    expect(config.theme).toBe("dark")
    expect("artifactFidelity" in config).toBe(false)
    const result = await settingsCmd(ctx, ["set", "theme", "light"])
    expect(result.ok).toBe(true)
    expect((await readConfig(ctx)).theme).toBe("light")
  })

  test("in a design it is ignored: the design opens and is drawn in full", async () => {
    const files: Record<string, unknown> = {
      "tokens.json": { radius: 8, fidelity: "low" },
      "fixtures.json": {},
      "components/map.json": {
        id: "map",
        name: "Map",
        shadcn: "custom",
        props: {},
        drawing: { svg: look("Plain"), looks: { low: look("Rough"), high: look("Finished") } },
      },
      "screens/home.json": {
        id: "home",
        name: "Home",
        fidelity: "low",
        root: { id: "top", kind: "stack", children: [{ id: "m", componentId: "map" }] },
      },
    }
    for (const part of ["components", "screens", "flows"]) await mkdir(join(root, part))
    for (const [name, value] of Object.entries(files))
      await writeFile(join(root, name), JSON.stringify(value))
    const read = await readDesignDir(root, root)
    if (!read.ok) throw new Error(JSON.stringify(read))
    const html = exportDesignInertHtml("Old design", read.data.model, { screenId: "home" })
    expect(html).toContain("Finished")
    expect(html).not.toContain("Rough")
  })

  test("Design review Auto skips wireframes and very small drafts, not a page that names a level", () => {
    const full = `<main>${"<section><h2>Row</h2><p>Real content</p></section>".repeat(40)}</main>`
    expect(isSketch(full)).toBe(false)
    expect(isSketch(`<main data-ql-fidelity="low">${full}</main>`)).toBe(false)
    expect(isSketch(`<!-- A QualityLayer wireframe: x -->${full}`)).toBe(true)
    expect(isSketch("<main>tiny</main>")).toBe(true)
  })
})
