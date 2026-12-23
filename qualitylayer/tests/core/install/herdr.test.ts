// The Herdr Desktop panel through the installer, in a temp HOME: placed into Herdr's `mods/` only
// where Herdr's home exists (never created), refreshed by every update, taken away by `herdr off`
// and by uninstall, which leaves HOME byte-identical apart from a file the person edited.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readdirSync, realpathSync } from "node:fs"
import { join } from "node:path"
import { HERDR_FILES, HERDR_HOME_PLACEHOLDER } from "../../../src/workflow/herdr-files.ts"
import { diff, snapshot } from "../../helpers/homeSnapshot.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../../helpers/tmpRepo.ts"

let repo: TmpRepo

beforeAll(async () => {
  await ensureBuilt()
})

afterEach(() => repo?.cleanup())

const real = () => realpathSync(repo.home)
const run = (args: string[]) => repo.run(args, { cwd: repo.home })
const defaultHome = () => join(real(), ".config", "herdr-app")
const panel = (herdrHome = defaultHome()) => join(herdrHome, "mods", "qualitylayer")

/** A temp HOME, with Herdr Desktop's home at its default place unless `herdr` is false. */
async function machine(herdr = true): Promise<void> {
  repo = await tmpRepo({ licence: "none" })
  // Herdr keeps its own settings there: its home is never empty once it has run.
  if (herdr) {
    mkdirSync(defaultHome(), { recursive: true })
    await Bun.write(join(defaultHome(), "settings.json"), "{}\n")
  }
}

async function installed(args: string[] = ["install"]): Promise<Record<string, unknown>> {
  const result = await run(args)
  expect(result.json.ok).toBe(true)
  return result.json
}

function expectPlaced(folder: string): void {
  for (const file of HERDR_FILES) expect(existsSync(join(folder, file.path))).toBe(true)
}

describe("the Herdr Desktop panel", () => {
  test("is placed where Herdr is installed, with this QualityLayer home written in", async () => {
    await machine()
    const report = await installed()
    expectPlaced(panel())
    expect(report.herdr).toBe(panel())
    for (const file of HERDR_FILES)
      expect(await Bun.file(join(panel(), file.path)).text()).not.toContain(HERDR_HOME_PLACEHOLDER)
  })

  test("is not placed, and Herdr's home is not created, where Herdr is not installed", async () => {
    await machine(false)
    const report = await installed()
    expect(report.herdr).toBeNull()
    expect(existsSync(defaultHome())).toBe(false)
    expect(existsSync(join(real(), ".config"))).toBe(false)
  })

  test("follows HERDR_APP_HOME", async () => {
    await machine(false)
    const custom = join(real(), "herdr-custom")
    mkdirSync(custom)
    repo.env.HERDR_APP_HOME = custom
    await installed()
    expectPlaced(panel(custom))
    expect(existsSync(defaultHome())).toBe(false)
  })

  test("an update places the shipped files again, over an edit", async () => {
    await machine()
    await installed()
    const main = join(panel(), "main.js")
    const shipped = await Bun.file(main).text()
    await Bun.write(main, "// edited\n")
    await installed(["install", "--refresh"])
    expect(await Bun.file(main).text()).toBe(shipped)
  })

  test("uninstall removes the panel and its cached pictures: HOME is byte-identical", async () => {
    await machine()
    const before = snapshot(repo.home)
    await installed()
    await Bun.write(join(panel(), "pictures", "x.svg"), "<svg/>\n")
    const removed = await run(["uninstall", "--purge"])
    expect(removed.json.ok).toBe(true)
    expect(existsSync(panel())).toBe(false)
    expect(diff(before, snapshot(repo.home))).toEqual([])
  })

  test("uninstall keeps a panel file the person edited, and reports it", async () => {
    await machine()
    await installed()
    const ui = join(panel(), "ui.js")
    await Bun.write(ui, "// mine\n")
    await Bun.write(join(panel(), "pictures", "x.svg"), "<svg/>\n")
    const removed = await run(["uninstall", "--purge"])
    expect(removed.json.ok).toBe(true)
    expect(removed.json.kept).toContain(ui)
    expect(await Bun.file(ui).text()).toBe("// mine\n")
    expect(existsSync(join(panel(), "main.js"))).toBe(false)
  })

  test("herdr off removes the panel at once and install places none; on places it again", async () => {
    await machine()
    const before = snapshot(repo.home)
    await installed()
    await Bun.write(join(panel(), "pictures", "x.svg"), "<svg/>\n")

    const off = await run(["settings", "set", "herdr", "off"])
    expect(off.json.ok).toBe(true)
    expect(off.json.note).toBe("The Herdr Desktop panel is removed.")
    expect(existsSync(panel())).toBe(false)
    expect(existsSync(join(defaultHome(), "mods"))).toBe(false)
    expect((await run(["settings", "get", "herdr"])).json.value).toBe("off")

    const report = await installed(["install", "--refresh"])
    expect(report.herdr).toBeNull()
    expect(existsSync(panel())).toBe(false)

    const on = await run(["settings", "set", "herdr", "on"])
    expect(on.json.note).toBe(`The Herdr Desktop panel is in ${panel()}.`)
    expectPlaced(panel())

    // Removed by a later install too, not only by the setting's own command.
    await run(["settings", "set", "herdr", "off"])
    await run(["settings", "set", "herdr", "on"])
    await Bun.write(join(repo.home, ".qualitylayer", "config.json"), '{"herdr":"off"}\n')
    await installed(["install", "--refresh"])
    expect(existsSync(panel())).toBe(false)

    await run(["uninstall", "--purge"])
    expect(diff(before, snapshot(repo.home))).toEqual([])
  }, 180_000)

  test("herdr takes only on or off", async () => {
    await machine()
    expect((await run(["settings", "set", "herdr", "maybe"])).json.ok).toBe(false)
  })

  test("HERDR_FILES embeds every mod file and icon, and mod.json exposes the Workflows and Artifacts palette actions", () => {
    const modDir = join(import.meta.dir, "../../../src/workflow/mod/herdr")
    const onDisk: string[] = []
    for (const entry of readdirSync(modDir, { withFileTypes: true })) {
      if (entry.isFile()) onDisk.push(entry.name)
      else if (entry.isDirectory()) {
        for (const child of readdirSync(join(modDir, entry.name)))
          onDisk.push(`${entry.name}/${child}`)
      }
    }
    const embedded = HERDR_FILES.map((file) => file.path).sort()
    expect(embedded).toEqual(onDisk.sort())
    for (const required of [
      "views-artifacts.js",
      "views-board.js",
      "views-task.js",
      "views-steps.js",
      "icons/list-todo.svg",
      "icons/shapes.svg",
      "icons/square-terminal.svg",
      "icons/code-2.svg",
      "icons/chevron-left.svg",
      "icons/file-text.svg",
      "icons/layers.svg",
      "icons/inbox.svg",
      "icons/globe.svg",
      "icons/refresh-cw.svg",
    ])
      expect(embedded).toContain(required)

    const modFile = HERDR_FILES.find((file) => file.path === "mod.json")
    expect(modFile).toBeDefined()
    if (!modFile) return
    const parsed = JSON.parse(modFile.text) as {
      overlay?: { width: number; height: number }
      palette: {
        title: string
        command: string
        args: { mod?: string; name?: string; props?: { tab?: string } }
      }[]
    }
    expect(parsed.overlay).toEqual({ width: 780, height: 640 })
    const splitTabs = parsed.palette
      .filter((item) => item.command === "pane.split")
      .map((item) => item.args.props?.tab ?? "workflows")
    expect(splitTabs).toEqual(["workflows", "artifacts"])
    expect(
      parsed.palette.some(
        (item) => item.command === "layout.switch" && item.args.name === "qualitylayer",
      ),
    ).toBe(true)
    expect(
      parsed.palette.some(
        (item) => item.command === "mod.open" && item.args.name === "qualitylayer",
      ),
    ).toBe(true)
  })

  test("install creates layouts/qualitylayer.json, activates it from main, and herdr off / uninstall restore main cleanly", async () => {
    await machine()
    const layoutsDir = join(defaultHome(), "layouts")
    mkdirSync(layoutsDir, { recursive: true })
    await Bun.write(
      join(layoutsDir, "main.json"),
      JSON.stringify({
        id: "root",
        name: "Herdr",
        children: [
          {
            id: "sidebar",
            type: "column",
            children: [
              { id: "sidebar-top", type: "block", size: { px: 46 } },
              { id: "sidebar-footer", type: "block", size: { px: 32 } },
            ],
          },
          {
            id: "work",
            type: "column",
            children: [
              { id: "tabs", type: "block", size: { px: 46 }, content: { mod: "sheet-tabs" } },
              {
                id: "work-body",
                type: "row",
                children: [
                  {
                    id: "sheet",
                    type: "row",
                    children: [
                      { id: "main", type: "block" },
                      { id: "panel", type: "column", hidden: true, children: [] },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }),
    )
    await Bun.write(join(defaultHome(), "shared.json"), `${JSON.stringify({ layout: "main" })}\n`)
    const before = snapshot(repo.home)

    await installed()
    const qlLayoutPath = join(layoutsDir, "qualitylayer.json")
    expect(existsSync(qlLayoutPath)).toBe(true)
    const qlLayout = JSON.parse(await Bun.file(qlLayoutPath).text()) as Record<string, unknown>
    expect(qlLayout.name).toBe("QualityLayer")
    expect(JSON.stringify(qlLayout)).toContain('"id":"ql-panel"')
    expect(JSON.stringify(qlLayout)).toContain('"id":"ql-toggle"')
    const sharedAfter = JSON.parse(await Bun.file(join(defaultHome(), "shared.json")).text()) as {
      layout?: string
    }
    expect(sharedAfter.layout).toBe("qualitylayer")

    const removed = await run(["uninstall", "--purge"])
    expect(removed.json.ok).toBe(true)
    expect(existsSync(qlLayoutPath)).toBe(false)
    expect(diff(before, snapshot(repo.home))).toEqual([])
  })
})
