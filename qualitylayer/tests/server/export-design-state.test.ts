import { expect, test } from "bun:test"
import { realCtx } from "../../src/ctx.ts"
import { withBridge } from "../../src/server/artifact-bridge.ts"
import { exportFile } from "../../src/server/export-files.ts"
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
