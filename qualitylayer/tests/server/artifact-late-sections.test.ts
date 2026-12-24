import { expect, test } from "bun:test"
import type { Page } from "@playwright/test"
import { withBridge } from "../../src/server/artifact-bridge.ts"
import { findChrome } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"

type Layout = { sections: { id: string; label: string }[]; size: { width: number; height: number } }
type Receipts = {
  layouts: Layout[]
  errors: string[]
  disconnected: string[]
  parentObservers: number
}
type Host = Window & { qa: Receipts; child: Window | null }

async function fixture() {
  const chrome = findChrome()
  if (!chrome) throw new Error("The late artifact-section regression requires Chrome")
  // Give the host page a real loopback origin (as the Cockpit App has); Chrome 158 aborts in
  // SiteInstanceImpl (`Check failed: has_site_`) when a sandboxed srcdoc iframe mounts under about:blank.
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      new Response("<!doctype html><html><body></body></html>", {
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
  })
  const browser = await chromium.launch({ executablePath: chrome, headless: true })
  const close = async () => {
    await browser.close()
    server.stop(true)
  }
  try {
    const page = await browser.newPage()
    await page.goto(`http://127.0.0.1:${server.port}/`)
    await page.evaluate(() => {
      const host = window as unknown as Host
      host.qa = { layouts: [], errors: [], disconnected: [], parentObservers: 0 }
      const Original = window.MutationObserver
      window.MutationObserver = class extends Original {
        constructor(callback: MutationCallback) {
          super(callback)
          host.qa.parentObservers++
        }
      }
      addEventListener("message", (event) => {
        if (event.source !== host.child) return
        const data = event.data
        if (data?.type === "fixture-disconnected") host.qa.disconnected.push(data.kind)
        if (data?.type !== "ql:artifact") return
        if (data.kind === "layout") host.qa.layouts.push(data)
        if (data.kind === "runtime-error") host.qa.errors.push(data.message)
      })
    })
    const html = withBridge(`<!doctype html><html><head><style>
      html,body{margin:0;width:600px;height:400px;overflow:hidden}
      #stage{height:300px;position:relative}
      section{position:absolute;left:20px;top:20px;width:240px;height:100px}
      #noise{position:absolute;left:300px;top:20px;width:20px;height:20px;overflow:hidden}
      </style><script>
      window.partQueries=0;
      const query=document.querySelectorAll.bind(document);
      document.querySelectorAll=(selector)=>{if(selector==='[data-screen-label][id]')window.partQueries++;return query(selector)};
      const R=window.ResizeObserver,M=window.MutationObserver;
      window.ResizeObserver=class extends R{disconnect(){parent.postMessage({type:'fixture-disconnected',kind:'resize'},'*');super.disconnect()}};
      window.MutationObserver=class extends M{disconnect(){parent.postMessage({type:'fixture-disconnected',kind:'parts'},'*');super.disconnect()}};
      </script></head><body><div id="stage"></div><script>
      setTimeout(()=>{const section=document.createElement('section');section.id='late-part';section.setAttribute('data-screen-label','Late named section');section.textContent='Loaded after the early layout';document.getElementById('stage').append(section)},900);
      </script></body></html>`)
    await page.evaluate((source) => {
      const frame = document.createElement("iframe")
      frame.width = "600"
      frame.height = "400"
      frame.setAttribute("sandbox", "allow-scripts")
      frame.srcdoc = source
      document.body.append(frame)
      ;(window as unknown as Host).child = frame.contentWindow
    }, html)
    const frame = page.frames().find((frame) => frame.parentFrame() !== null)
    if (!frame) throw new Error("The artifact fixture frame was not created")
    await frame.waitForSelector("#stage")
    return { close, page, frame }
  } catch (error) {
    await close()
    throw error
  }
}

const receipts = (page: Page) => page.evaluate(() => (window as unknown as Host).qa)
async function sections(page: Page, ids: string[]) {
  await page.waitForFunction(
    (wanted) => {
      const current = (window as unknown as Host).qa.layouts.at(-1)
      return (
        current !== undefined &&
        JSON.stringify(current.sections.map((section) => section.id).sort()) ===
          JSON.stringify([...wanted].sort())
      )
    },
    ids,
    { timeout: 45_000 },
  )
}

test("late named sections update without a resize, text churn or leaked parent observers", async () => {
  const { close, page, frame } = await fixture()
  try {
    await frame.waitForSelector("#late-part")
    await sections(page, ["late-part"])
    const first = await receipts(page)
    expect(first.layouts.at(-1)?.size).toMatchObject({ width: 600, height: 400 })
    expect(first.layouts.at(-1)?.sections[0]?.label).toBe("Late named section")

    const queries = await frame.evaluate(async () => {
      const inner = window as unknown as Window & { partQueries: number }
      const before = inner.partQueries
      const noise = document.createElement("div")
      noise.id = "noise"
      document.getElementById("stage")?.append(noise)
      for (let i = 0; i < 100; i++) {
        const child = document.createElement("span")
        child.id = `ordinary-${i}`
        child.textContent = String(i)
        noise.append(child)
        child.textContent = `Updated ${i}`
      }
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
      return { before, after: inner.partQueries }
    })
    expect(queries.after).toBe(queries.before)
    expect((await receipts(page)).layouts).toHaveLength(first.layouts.length)

    await frame.evaluate(() =>
      dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })),
    )
    expect((await receipts(page)).disconnected).toEqual([])

    await frame.evaluate(() => {
      const part = document.createElement("section")
      part.id = "unlabelled"
      document.getElementById("stage")?.append(part)
    })
    await sections(page, ["late-part"])
    await frame.evaluate(() =>
      document.getElementById("unlabelled")?.setAttribute("data-screen-label", "Added label"),
    )
    await sections(page, ["late-part", "unlabelled"])
    await frame.evaluate(() => {
      const part = document.getElementById("unlabelled")
      if (!part) throw new Error("Missing prepared section")
      part.id = "renamed-part"
      part.setAttribute("data-screen-label", "Renamed label")
    })
    await sections(page, ["late-part", "renamed-part"])
    expect(
      (await receipts(page)).layouts.at(-1)?.sections.find((part) => part.id === "renamed-part")
        ?.label,
    ).toBe("Renamed label")
    await frame.evaluate(() =>
      document.getElementById("renamed-part")?.removeAttribute("data-screen-label"),
    )
    await sections(page, ["late-part"])
    await frame.evaluate(() => document.getElementById("late-part")?.remove())
    await sections(page, [])
    const beforeClose = await receipts(page)
    await frame.evaluate(() =>
      dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })),
    )
    expect((await receipts(page)).disconnected).toEqual([])
    await frame.evaluate(() =>
      dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false })),
    )
    await page.waitForFunction(
      () => {
        const closed = (window as unknown as Host).qa.disconnected
        return closed.includes("resize") && closed.includes("parts")
      },
      undefined,
      { timeout: 45_000 },
    )
    await page.locator("iframe").evaluate((frame) => frame.remove())
    await page.evaluate(() => document.body.append(document.createElement("div")))
    const closed = await receipts(page)
    expect(closed.layouts).toHaveLength(beforeClose.layouts.length)
    expect(closed.parentObservers).toBe(first.parentObservers)
    expect(closed.errors).toEqual([])
  } finally {
    await close()
  }
})

test("the artifact bridge still exposes authored runtime failures", async () => {
  const { close, page, frame } = await fixture()
  try {
    await frame.evaluate(() =>
      dispatchEvent(new ErrorEvent("error", { message: "Synthetic artifact failure" })),
    )
    await page.waitForFunction(
      () => (window as unknown as Host).qa.errors.includes("Synthetic artifact failure"),
      undefined,
      { timeout: 45_000 },
    )
    expect((await receipts(page)).errors).toContain("Synthetic artifact failure")
  } finally {
    await close()
  }
})
