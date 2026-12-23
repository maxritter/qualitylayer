import { afterAll, expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { chromeRenderer } from "../../src/cli/commands/plan-export.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { capturePlanAssets } from "../../src/core/plan-assets.ts"
import { createTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { exportFile } from "../../src/server/export-files.ts"
import { findChrome, stopRenderBrowsers } from "../../src/server/render.ts"
import { replaceBody } from "../helpers/taskDocs.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

const chrome = findChrome((name) => process.env[name])
const html = `<!doctype html><meta name="viewport" content="width=640"><title>Booking</title><body style="margin:0"><script>
document.body.innerHTML='<header>Editor toolbar</header><div data-ql-state="Overview">Private draft</div><div data-ql-state="Confirmed" hidden><section id="confirmed" data-screen-label="Confirmed" style="font:24px system-ui;height:240px;background:#dff4e8;padding:24px"><h1>Confirmed</h1><button style="font:inherit">Back to walks</button></section></div>'</script>`
afterAll(stopRenderBrowsers)
test.skipIf(!chrome)(
  "the exact script-rendered state survives Plan, HTML, PDF and PNG",
  async () => {
    const repo = await tmpRepo({ licence: "none" })
    try {
      const ctx = realCtx({ env: repo.env, cwd: repo.repo })
      const ref = await resolveRepo(ctx)
      if (!ref.ok) throw Error(ref.error.message)
      const task = await createTask(ctx, ref.data, "Booking", { type: "feature" })
      await mkdir(join(task.dir, "artifacts"), { recursive: true })
      await writeFile(join(task.dir, "artifacts/booking.html"), html)
      const file = join(task.dir, "01-plan.md")
      await writeFile(
        file,
        replaceBody(
          await readFile(file, "utf8"),
          "# Booking\n\n<!-- ql:artifact booking#confirmed -->\n<!-- /ql:artifact -->\n",
        ),
      )
      const [asset] = await capturePlanAssets(ctx, task, chromeRenderer(ctx))
      expect(asset?.status).toBe("captured")
      if (!asset?.file) throw Error("Plan did not retain the selected state")
      const picture = await readFile(join(task.dir, asset.file))
      expect(picture.readUInt32BE(20)).toBe(288)
      for (const format of ["html", "png", "pdf"]) {
        const result = await exportFile(ctx, {
          title: "Confirmed",
          name: "receipt",
          format,
          pages: [{ title: "Booked", width: 640, html, section: "confirmed" }],
        })
        if (!result.ok) throw Error(result.error.message)
        const output = Buffer.from(result.data.base64, "base64")
        if (format === "html") {
          // The selected part leaves as text, and nothing else of its page comes along.
          expect(output.toString()).toContain("Back to walks")
          expect(output.toString()).not.toContain("Private draft")
          expect(output.toString()).not.toMatch(/<script[\s>]/i)
        }
        if (format === "png") expect(output.equals(picture)).toBe(true)
        if (format === "pdf") expect(output.subarray(0, 5).toString()).toBe("%PDF-")
      }
    } finally {
      await repo.cleanup()
    }
  },
  45000,
)
test.skipIf(!chrome)(
  "a PDF holds what the scripts drew as text, and says when only a picture could",
  async () => {
    const drawn = (script: string, body = '<div id="root"></div>') =>
      `<!doctype html><title>Workspace</title><body>${body}<script>${script}</script></body>`
    const pdf = (title: string, source: string) =>
      exportFile(realCtx(), {
        format: "pdf",
        title,
        name: "workspace",
        pages: [{ html: source, width: 800, title }],
      })
    const text = await pdf(
      "Workspace",
      drawn('document.getElementById("root").innerHTML="<h1>Exports</h1><p>Nightly</p>"'),
    )
    if (!text.ok) throw Error(text.error.message)
    expect(text.data.warning).toBeUndefined()
    const canvas = await pdf(
      "Chart",
      drawn(
        'document.querySelector("canvas").getContext("2d").fillRect(0,0,90,90)',
        "<canvas></canvas>",
      ),
    )
    if (!canvas.ok) throw Error(canvas.error.message)
    expect(canvas.data.warning).toBe(
      "“Chart” draws on a canvas, so this PDF holds a picture of it with no selectable text.",
    )
    const blank = await pdf("Blank", drawn("void 0"))
    expect(blank.ok).toBe(false)
    if (!blank.ok) expect(blank.error.message).toContain("shows nothing")
  },
  45000,
)

test("the viewer can identify the owning state of a nested section", async () => {
  const { readBridge } = await import("../../src/ui/artifact/artifact-frame-bridge.ts")
  const got = readBridge({
    type: "ql:artifact",
    kind: "layout",
    size: { width: 640, height: 480 },
    states: ["Overview", "Confirmed"],
    sections: [{ id: "receipt", label: "Receipt", state: "Confirmed", top: 0 }],
  })
  expect(got?.kind === "layout" && got.layout.parts[0]).toMatchObject({ state: "Confirmed" })
})

test("static focused HTML keeps the selected content, links and selectable text", async () => {
  const source =
    '<html><style>article { color: green }</style><body><aside>Private draft</aside><main id="steps"><section data-ql-state="First">Other patient</section><section data-ql-state="Done" hidden><article id="receipt"><h2>Appointment confirmed</h2><a href="https://example.com/booking">View appointment</a></article></section></main></body></html>'
  for (const section of ["receipt", "steps"]) {
    const result = await exportFile(realCtx(), {
      title: "Booked",
      name: "booked",
      format: "html",
      pages: [{ html: source, width: 900, title: "Booked", section, state: "Done" }],
    })
    if (!result.ok) throw Error(result.error.message)
    const output = Buffer.from(result.data.base64, "base64").toString()
    expect(output).toContain("Appointment confirmed")
    expect(output).toContain("https://example.com/booking")
    expect(output).not.toContain("Other patient")
    expect(output).not.toContain("Private draft")
    expect(output).not.toContain("data:image/png;base64,")
  }
  const missing = await exportFile(realCtx(), {
    title: "Missing",
    name: "missing",
    format: "html",
    pages: [{ html: source, width: 900, title: "Missing", section: "absent" }],
  })
  expect(missing.ok).toBe(false)
})
