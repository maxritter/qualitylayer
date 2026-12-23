// An artifact's page as Markdown with its pictures, as formatted text for the clipboard, and on paper:
// every alternative of a switch is there, whichever one the person had open.

import { expect, test } from "bun:test"
import { inflateRawSync } from "node:zlib"
import { reportPage } from "../../src/core/automations/report-page.ts"
import { withBridge } from "../../src/server/artifact-bridge.ts"
import { exportFile } from "../../src/server/export-files.ts"
import { findChrome } from "../../src/server/render.ts"
import { memCtx } from "../helpers/memCtx.ts"

const chrome = findChrome((name) => process.env[name])
const ctxWith = (browser: string) => memCtx({ env: { QUALITYLAYER_CHROME: browser } }).ctx

/** A result page as an agent draws one: a switch its own script works, and words. */
const PAGE = withBridge(`<!doctype html><html lang="en"><head><title>Result</title><style>
.stage{position:relative;height:120px;overflow:hidden}.stage>div{position:absolute;inset:0}.off{visibility:hidden}</style></head><body><main>
<h1>Usage billing</h1><p>Every request is counted once and lands on the invoice.</p>
<section id="screen" data-screen-label="The account page"><h2>The account page</h2>
<div role="group"><button>Before</button><button>Built</button></div>
<div class="stage"><div data-ql-view="Before"><p>14 of 15 seats</p></div><div data-ql-view="Built"><p>138,320 requests</p></div></div></section>
<section id="cost" data-screen-label="What it costs"><h2>What it costs</h2><p>Under two milliseconds.</p></section></main>
<script>document.querySelector('[data-ql-view=Before]').className="off";
document.querySelector("#cost p").append(" Measured today.")</script></body></html>`)

const input = (format: string, extra = {}) => ({
  format,
  title: "Usage billing",
  name: "usage",
  pages: [{ title: "Usage billing", html: PAGE, width: 900 }],
  ...extra,
})

/** A stored or deflated ZIP's files by name. */
function unzip(base64: string): Map<string, Buffer> {
  const zip = Buffer.from(base64, "base64")
  const files = new Map<string, Buffer>()
  for (let at = 0; zip.readUInt32LE(at) === 0x04034b50; ) {
    const [method, size, names, extra] = [
      zip.readUInt16LE(at + 8),
      zip.readUInt32LE(at + 18),
      zip.readUInt16LE(at + 26),
      zip.readUInt16LE(at + 28),
    ]
    const start = at + 30 + names + extra
    const body = zip.subarray(start, start + size)
    files.set(
      zip.subarray(at + 30, at + 30 + names).toString(),
      method === 0 ? body : inflateRawSync(body),
    )
    at = start + size
  }
  return files
}

test.skipIf(chrome === null)(
  "Markdown holds the words the page shows, both sides of a switch and a picture of the drawn section",
  async () => {
    const made = await exportFile(ctxWith(chrome as string), input("markdown"))
    if (!made.ok) throw new Error(made.error.message)
    expect(made.data).toMatchObject({ name: "usage.zip", type: "application/zip" })
    expect(made.data.warning).toBeUndefined()
    const files = unzip(made.data.base64)
    expect([...files.keys()]).toEqual(["usage.md", "assets/screen.png", "manifest.json"])
    expect(files.get("usage.md")?.toString()).toBe(`# Usage billing

Every request is counted once and lands on the invoice.

## The account page

**Before**

14 of 15 seats

**Built**

138,320 requests

![The account page](assets/screen.png)

## What it costs

Under two milliseconds. Measured today.
`)
    expect(files.get("assets/screen.png")?.subarray(1, 4).toString()).toBe("PNG")
  },
)

test("without a browser the words still come, and the reply says the pictures are missing", async () => {
  const made = await exportFile(ctxWith("none"), input("markdown"))
  if (!made.ok) throw new Error(made.error.message)
  const files = unzip(made.data.base64)
  expect([...files.keys()]).toEqual(["usage.md", "manifest.json"])
  expect(files.get("usage.md")?.toString()).toContain("**Before**\n\n14 of 15 seats")
  expect(made.data.warning).toBe("Chrome was not found, so the text comes without its pictures.")
})

test("a copy for Confluence and Jira is formatted text, and only a page is copied so", async () => {
  const made = await exportFile(ctxWith("none"), input("markdown", { copy: true }))
  if (!made.ok) throw new Error(made.error.message)
  expect(made.data.type).toBe("text/html;charset=utf-8")
  const html = Buffer.from(made.data.base64, "base64").toString()
  expect(html).toContain("<h1>Usage billing</h1>")
  expect(html).toContain("<strong>Before</strong>")
  expect((await exportFile(ctxWith("none"), input("html", { copy: true }))).ok).toBe(false)
})

test("a page without words is no Markdown document", async () => {
  const pages = [{ title: "Empty", html: "<body><canvas></canvas></body>", width: 900 }]
  const made = await exportFile(ctxWith("none"), input("markdown", { pages }))
  expect(made.ok).toBe(false)
})

test.skipIf(chrome === null)(
  "a PDF prints every alternative of a switch under its caption",
  async () => {
    const { designBodies } = await import("../../src/server/export-design.ts")
    const { withAllViews } = await import("../../src/server/export-views.ts")
    const { withoutBridge } = await import("../../src/server/artifact-bridge.ts")
    const page = { title: "Usage", html: withAllViews(withoutBridge(PAGE)), width: 900 }
    const ctx = ctxWith(chrome as string)
    const { bodies } = await designBodies(
      ctx,
      { format: "pdf", title: "Usage", name: "usage", pages: [page] },
      [],
    )
    const seen = bodies.replace(/<style[\s\S]*?<\/style>/g, "")
    expect(seen).toMatch(
      />Before<\/p>[\s\S]*14 of 15 seats[\s\S]*>Built<\/p>[\s\S]*138,320 requests/,
    )
    // The switch is gone, and nothing of an alternative is marked as not shown.
    expect(seen).toMatch(/<div role="group"[^>]*hidden/)
    expect(seen).not.toMatch(/data-ql-view="Before"[^>]*hidden=/)
    const pdf = await exportFile(ctx, input("pdf"))
    if (!pdf.ok) throw new Error(pdf.error.message)
    expect(Buffer.from(pdf.data.base64, "base64").subarray(0, 5).toString()).toBe("%PDF-")
  },
)

test.skipIf(chrome === null)(
  "a scheduled report leaves the App in every format, as inert as it is shown",
  async () => {
    const html = reportPage(
      "<!doctype html><html><body><h1>One needs you</h1><p>Anna asked a question.</p></body></html>",
    )
    const report = { pages: [{ title: "Watcher", html, width: 1280, file: "report.html" }] }
    const firstBytes: Record<string, string> = { pdf: "%PDF", png: "PNG", markdown: "PK" }
    for (const [format, start] of Object.entries(firstBytes)) {
      const made = await exportFile(ctxWith(chrome ?? ""), input(format, report))
      if (!made.ok) throw new Error(`${format}: ${made.error.message}`)
      expect(Buffer.from(made.data.base64, "base64").subarray(0, 8).toString("latin1")).toContain(
        start,
      )
    }
    const copied = await exportFile(
      ctxWith(chrome ?? ""),
      input("markdown", { ...report, copy: true }),
    )
    if (!copied.ok) throw new Error(copied.error.message)
    expect(Buffer.from(copied.data.base64, "base64").toString()).toContain("Anna asked a question.")
  },
  60_000,
)
