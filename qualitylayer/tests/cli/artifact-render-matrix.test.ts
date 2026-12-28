// `artifact shot --matrix` and `artifact check --render` through the real binary: four pictures per call,
// the page's runtime errors as findings, the theme as a signal on the page, and the no-Chrome answer.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { findChrome } from "../../src/server/render.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo

beforeAll(async () => {
  await ensureBuilt()
})

afterEach(() => {
  repo?.cleanup()
})

const hasChrome = findChrome((n) => process.env[n]) !== null

const page = (body: string, head = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Matrix</title><meta name="description" content="A page for the render matrix"><meta name="viewport" content="width=900">${head}</head><body>${body}</body></html>`

/** Make an artifact of this name and replace its page. */
async function artifactWith(name: string, html: string): Promise<void> {
  const made = await repo.run(["artifact", "new", name])
  expect(made.json.ok).toBe(true)
  await Bun.write(String(made.json.path), html)
}

describe("artifact shot --matrix", () => {
  test("does not combine with --width, --theme or --out", async () => {
    repo = await tmpRepo()
    await repo.run(["artifact", "new", "options"])
    for (const flags of [
      ["--width", "800"],
      ["--theme", "dark"],
      ["--out", "x.png"],
    ]) {
      const refused = await repo.run(["artifact", "shot", "options", "--matrix", ...flags])
      expect(refused.json.ok).toBe(false)
      expect((refused.json.error as { code: string }).code).toBe("bad_args")
      expect((refused.json.error as { message: string }).message).toContain("--matrix")
    }
  })

  test.skipIf(!hasChrome)(
    "reports the height of a capped shot and can capture its final section",
    async () => {
      repo = await tmpRepo()
      await artifactWith(
        "tall",
        page(
          '<div style="height:16500px"></div><section id="last" data-screen-label="Last">Final section</section>',
        ),
      )
      const full = await repo.run(["artifact", "shot", "tall", "--width", "390"])
      expect(full.json.ok).toBe(true)
      expect(full.json.clipped).toMatchObject({ capturedHeight: 16000 })
      const last = await repo.run([
        "artifact",
        "shot",
        "tall",
        "--section",
        "last",
        "--width",
        "390",
      ])
      expect(last.json.ok).toBe(true)
      expect(last.json.clipped).toBeUndefined()
    },
  )

  test.skipIf(!hasChrome)(
    "draws the artifact's width and 390, each light and dark, in one call",
    async () => {
      repo = await tmpRepo()
      await artifactWith("options", page("<h1>Options</h1><p>Shown four ways</p>"))
      const drawn = await repo.run(["artifact", "shot", "options", "--matrix"])
      expect(drawn.json.ok).toBe(true)
      const pictures = drawn.json.pictures as {
        picture: string
        width: number
        theme: string
        errors: string[]
        blocked: string[]
      }[]
      expect(pictures.map((p) => [p.width, p.theme])).toEqual([
        [900, "light"],
        [900, "dark"],
        [390, "light"],
        [390, "dark"],
      ])
      expect(drawn.json.errors).toBe(0)
      const files = drawn.json.files as string[]
      expect(files).toEqual(pictures.map((p) => p.picture))
      expect(drawn.json.written).toEqual(files)
      for (const each of pictures) {
        expect(each.errors).toEqual([])
        expect(each.blocked).toEqual([])
        expect(existsSync(each.picture)).toBe(true)
        expect(each.picture).toMatch(new RegExp(`options-${each.theme}-${each.width}\\.png$`))
      }
      const proc = Bun.spawn([BINARY, "artifact", "shot", "options", "--matrix"], {
        cwd: repo.repo,
        env: repo.env,
        stdout: "pipe",
        stderr: "pipe",
      })
      const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
      expect(code).toBe(0)
      expect(stdout).toContain("written:\n")
      for (const file of files) expect(stdout).toContain(file)
    },
  )

  test.skipIf(!hasChrome)(
    "counts what the page raised, and a single shot reports it too",
    async () => {
      repo = await tmpRepo()
      await artifactWith(
        "broken",
        page("<h1>Broken</h1><script>throw new Error('boom on load')</script>"),
      )
      const matrix = await repo.run(["artifact", "shot", "broken", "--matrix"])
      expect(matrix.json.ok).toBe(true)
      expect(matrix.json.errors).toBe(4)
      const single = await repo.run(["artifact", "shot", "broken"])
      expect(single.json.ok).toBe(true)
      expect((single.json.errors as string[]).join("\n")).toContain("boom on load")
      expect(single.json.blocked).toEqual([])
    },
  )

  test.skipIf(!hasChrome)(
    "draws a page styled only by [data-theme=dark] dark under --theme dark",
    async () => {
      repo = await tmpRepo()
      await artifactWith(
        "themed",
        page(
          "<p>Only data-theme decides</p>",
          "<style>body{margin:0;min-height:100vh;background:#ffffff}html[data-theme=dark] body{background:#101820}</style>",
        ),
      )
      const light = await repo.run(["artifact", "shot", "themed", "--theme", "light"])
      const dark = await repo.run(["artifact", "shot", "themed", "--theme", "dark"])
      const lightBytes = await Bun.file(String(light.json.picture)).bytes()
      const darkBytes = await Bun.file(String(dark.json.picture)).bytes()
      expect(Buffer.compare(lightBytes, darkBytes)).not.toBe(0)
    },
  )

  test.skipIf(!hasChrome)(
    "prints the exact written PNG path in both JSON and human text output for --out",
    async () => {
      repo = await tmpRepo()
      await artifactWith("confirm", page("<h1>Confirm path</h1>"))
      const out = join(repo.root, "out", "confirm.png")
      const jsonOut = await repo.run(["artifact", "shot", "confirm", "--out", out])
      expect(jsonOut.json).toMatchObject({ ok: true, picture: out, file: out, written: out })
      expect(existsSync(out)).toBe(true)

      const outText = join(repo.root, "out", "confirm-text.png")
      const proc = Bun.spawn([BINARY, "artifact", "shot", "confirm", "--out", outText], {
        cwd: repo.repo,
        env: repo.env,
        stdout: "pipe",
        stderr: "pipe",
      })
      const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
      expect(code).toBe(0)
      expect(stdout).toContain(`written: ${outText}`)
      expect(existsSync(outText)).toBe(true)
    },
  )
})

const SWITCH = page(
  '<h1>Invoice</h1><div data-ql-view="Before">Short</div><div data-ql-view="After" hidden><p style="width:90px;white-space:nowrap;overflow:hidden">Total for the whole of December</p></div>',
)

describe("a page with a switch", () => {
  test.skipIf(!hasChrome)("is checked on every side, and --views pictures them all", async () => {
    repo = await tmpRepo()
    await artifactWith("switch", SWITCH)
    const checked = await repo.run(["artifact", "check", "switch", "--render"])
    expect(checked.json.valid).toBe(false)
    const findings = checked.json.findings as { rule: string; message: string }[]
    expect(findings.map(({ rule }) => rule)).toEqual(["cut-text", "cut-text"])
    expect(findings[0]?.message).toContain(
      '900px: "Total for the whole of December", on the side "After"',
    )
    expect(checked.json.next).toContain("--views")
    const one = await repo.run(["artifact", "shot", "switch"])
    const all = await repo.run(["artifact", "shot", "switch", "--views"])
    expect(String(all.json.picture)).toEndWith("switch-views-light-900.png")
    const [first, both] = await Promise.all(
      [one, all].map(({ json }) => Bun.file(String(json.picture)).bytes()),
    )
    expect(Buffer.compare(first as Uint8Array, both as Uint8Array)).not.toBe(0)
  })

  test.skipIf(!hasChrome)("--views says so where a page has none", async () => {
    repo = await tmpRepo()
    await artifactWith("plain", page("<h1>Plain</h1>"))
    const refused = await repo.run(["artifact", "shot", "plain", "--views"])
    expect(refused.json.ok).toBe(false)
    expect((refused.json.error as { message: string }).message).toContain("data-ql-view")
  })
})

describe("artifact check --render", () => {
  test.skipIf(!hasChrome)(
    "a page that throws on load fails with a runtime-error finding",
    async () => {
      repo = await tmpRepo()
      await artifactWith(
        "broken",
        page(
          "<h1>Broken</h1><script>console.error('drawn wrong'); throw new Error('boom on load')</script>",
        ),
      )
      const checked = await repo.run(["artifact", "check", "broken", "--render"])
      expect(checked.json.ok).toBe(true)
      expect(checked.json.valid).toBe(false)
      expect(checked.json.verification).toBe("source and render")
      const findings = checked.json.findings as { rule: string; message: string }[]
      const runtime = findings.filter((f) => f.rule === "runtime-error")
      expect(runtime.length).toBeGreaterThanOrEqual(4)
      expect(runtime.some((f) => /^900px light: .*boom on load/.test(f.message))).toBe(true)
      expect(runtime.some((f) => /^390px dark: .*drawn wrong/.test(f.message))).toBe(true)
      // Without --render the same page passes the source check.
      const source = await repo.run(["artifact", "check", "broken"])
      expect(source.json.valid).toBe(true)
      expect(source.json.verification).toBe("source only")
    },
  )

  test.skipIf(!hasChrome)(
    "a page that asks for the network has a blocked-request finding",
    async () => {
      repo = await tmpRepo()
      await artifactWith(
        "remote",
        page(
          "<h1>Remote</h1><script>fetch('https://example.com/data.json').catch(() => {})</script>",
        ),
      )
      const checked = await repo.run(["artifact", "check", "remote", "--render"])
      expect(checked.json.valid).toBe(false)
      const findings = checked.json.findings as { rule: string; message: string }[]
      expect(
        findings.some(
          (f) =>
            f.rule === "blocked-request" && f.message.includes("https://example.com/data.json"),
        ),
      ).toBe(true)
    },
  )

  test.skipIf(!hasChrome)("a clean page is valid after source and render", async () => {
    repo = await tmpRepo()
    await artifactWith("clean", page("<h1>Clean</h1><p>Nothing goes wrong</p>"))
    const checked = await repo.run(["artifact", "check", "clean", "--render"])
    expect(checked.json.findings).toEqual([])
    expect(checked.json.valid).toBe(true)
    expect(checked.json.verification).toBe("source and render")
  })

  test.skipIf(!hasChrome)(
    "names a desktop page's own widths, and after a render only what is left to do",
    async () => {
      repo = await tmpRepo()
      const desktop = page("<h1>Desktop</h1>", '<meta name="ql:surface" content="desktop">')
      await artifactWith("single", desktop)
      const made = await repo.run(["artifact", "new", "several", "--folder"])
      const entry = String(made.json.path)
      await Bun.write(entry, desktop)
      await Bun.write(entry.replace(/index\.html$/, "two.html"), desktop)
      const pagesOf = async (name: string, ...flags: string[]) => {
        const { json } = await repo.run(["artifact", "check", name, ...flags])
        expect(json.scope).toBe("project")
        return (json.pages ?? [json]) as { then_do?: string; next?: string }[]
      }
      for (const [name, count] of [
        ["single", 1],
        ["several", 2],
      ] as const) {
        const source = await pagesOf(name)
        expect(source).toHaveLength(count)
        for (const each of source) expect(each.then_do).toContain("Render at 900 and 1024 in")
        const rendered = await pagesOf(name, "--render")
        expect(rendered).toHaveLength(count)
        for (const each of rendered) {
          expect(each.next).toContain("loaded at 900 and 1024 px")
          expect(each).not.toHaveProperty("then_do")
        }
      }
    },
  )

  test("--json prints one JSON object, for one page and for several", async () => {
    repo = await tmpRepo()
    const made = await repo.run(["artifact", "new", "folder", "--folder"])
    expect(made.json.ok).toBe(true)
    const entry = String(made.json.path)
    await Bun.write(entry.replace(/index\.html$/, "two.html"), await Bun.file(entry).text())
    const env = { QUALITYLAYER_CHROME: "none" }
    for (const extra of [["--page", "two.html"], []]) {
      const checked = await repo.run(["artifact", "check", "folder", "--render", ...extra], { env })
      // The whole stdout parses: no plain text lines before or after the object.
      expect(() => JSON.parse(checked.stdout)).not.toThrow()
      expect(checked.stdout.trim().startsWith("{")).toBe(true)
      expect(checked.stdout.trim().split("\n")).toHaveLength(1)
    }
  })

  test("without Chrome it stays a source check and says rendering needs Chrome", async () => {
    repo = await tmpRepo()
    await artifactWith("clean", page("<h1>Clean</h1>"))
    const checked = await repo.run(["artifact", "check", "clean", "--render"], {
      env: { QUALITYLAYER_CHROME: "none" },
    })
    expect(checked.json.ok).toBe(true)
    expect(checked.json.valid).toBe(true)
    expect(checked.json.verification).toBe("source only")
    expect((checked.json.notes as string[]).join(" ")).toContain("needs Chrome or Chromium")
  })

  test("refuses flags it does not know", async () => {
    repo = await tmpRepo()
    await artifactWith("clean", page("<h1>Clean</h1>"))
    const refused = await repo.run(["artifact", "check", "clean", "--matrix"])
    expect(refused.json.ok).toBe(false)
    expect((refused.json.error as { message: string }).message).toContain("[--render]")
  })
})
