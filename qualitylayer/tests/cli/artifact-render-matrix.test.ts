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
})
