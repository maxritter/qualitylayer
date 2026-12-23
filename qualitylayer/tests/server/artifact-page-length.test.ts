// A page the App shows at its full length, in a real browser: its frame takes the height the bridge
// says, as the App does it, so a page that follows its window must not grow without end.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { type Browser, findChrome, launchChrome, type Page } from "../../scripts/chrome.ts"
import { withBridge } from "../../src/server/artifact-bridge.ts"

const chrome = findChrome()
let browser: Browser | null = null
/** The App's own page has an address: a sandboxed frame inside about:blank ends Chrome on Linux. */
const app = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: () =>
    new Response("<!doctype html><title>App</title><body></body>", {
      headers: { "content-type": "text/html" },
    }),
})
beforeAll(async () => {
  if (chrome) browser = await launchChrome(chrome)
})
afterAll(async () => {
  await browser?.close()
  await app.stop(true)
})

type Said = { kind?: string; [key: string]: unknown }

/** The App's side: a frame that is always as tall as the page last said, and all it said. */
const host = (html: string, full: boolean) => `(() => {
  document.body.style.margin = "0";
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.style.cssText = "display:block;border:0;width:900px;height:600px";
  window.said = [];
  addEventListener("message", (event) => {
    if (event.source !== frame.contentWindow || event.data?.type !== "ql:artifact") return;
    window.said.push(event.data);
    if (event.data.kind === "layout") frame.style.height = event.data.size.height + "px";
  });
  window.tell = (data) => frame.contentWindow.postMessage({ type: "ql:artifact", ...data }, "*");
  const mode = { kind: "mode", mark: true, armed: false, code: ["src/usage.tsx", "src/later.ts"], full: ${full}, theme: "light" };
  frame.addEventListener("load", () => { window.tell(mode); window.ready = true });
  frame.srcdoc = ${JSON.stringify(html).replaceAll("</script", "<\\/script")};
  document.body.append(frame);
})()`

async function shown(body: string, { full = true, head = "" } = {}): Promise<Page> {
  if (browser === null) throw new Error("no Chrome")
  const page = await browser.open(app.url.href)
  await page.waitFor("location.protocol === 'http:' && document.readyState === 'complete'")
  const html = `<!doctype html><html lang="en"><head><title>t</title><style>body{margin:0}${head}</style></head><body>${body}</body></html>`
  await page.evaluate(host(withBridge(html), full))
  await page.waitFor("window.ready === true && window.said.some((m) => m.kind === 'layout')")
  await settled(page)
  return page
}

/** Until the page has said the same height for a while: nothing more follows from it. */
const settled = (page: Page) =>
  page.evaluate(`new Promise((done) => {
    let seen = -1, same = 0;
    const look = () => {
      const count = window.said.filter((m) => m.kind === "layout").length;
      if (count === seen) same++; else { same = 0; seen = count; }
      if (same >= 8 || count > 60) done(true); else setTimeout(look, 60);
    };
    look();
  })`)

const heightOf = (page: Page) =>
  page.evaluate<number>("window.said.filter((m) => m.kind === 'layout').at(-1).size.height")
const layouts = (page: Page) =>
  page.evaluate<number>("window.said.filter((m) => m.kind === 'layout').length")
const last = (page: Page, kind: string) =>
  page.evaluate<Said | null>(
    `window.said.filter((m) => m.kind === ${JSON.stringify(kind)}).at(-1) ?? null`,
  )

const inBrowser = (name: string, run: () => Promise<void>) =>
  test.skipIf(chrome === null)(name, run)

inBrowser("a page as tall as its window keeps an ordinary window's height", async () => {
  const cases = [
    {
      head: ".hero{min-height:100vh;padding:60px 0}",
      body: '<div class="hero">Hello</div>',
      at: 920,
    },
    { head: ".s{height:100dvh}", body: '<div class="s">1</div><div class="s">2</div>', at: 1600 },
    { head: "", body: '<div style="min-height:calc(100vh + 40px)">Hello</div>', at: 840 },
    {
      head: "html{height:100%}body{min-height:100%;padding:50px 0}",
      body: '<div style="height:700px">Hello</div>',
      at: 800,
    },
  ]
  for (const each of cases) {
    const page = await shown(each.body, { head: each.head })
    expect(await heightOf(page)).toBe(each.at)
    expect(await layouts(page)).toBeLessThan(8)
  }
})

inBrowser("the loop also ends in a frame that did not ask for the full length", async () => {
  const page = await shown('<div class="hero">Hello</div>', {
    full: false,
    head: ".hero{min-height:100vh;padding:60px 0}",
  })
  expect(await heightOf(page)).toBeLessThan(1000)
  expect(await layouts(page)).toBeLessThan(12)
})

inBrowser("a script that keeps growing the page with its frame is stopped", async () => {
  const page = await shown(
    `<div id="a">Hello</div><script>const grow=()=>{document.getElementById("a").style.height=innerHeight+50+"px"};grow();addEventListener("resize",grow)</script>`,
  )
  expect(await heightOf(page)).toBeLessThan(3000)
})

/** Presses the page's own first button: Tab into the frame, then Enter. */
async function press(page: Page): Promise<void> {
  await page.evaluate("document.querySelector('iframe').focus()")
  await page.press("Tab")
  await page.press("Enter")
  await settled(page)
}

inBrowser("a switch to a shorter part makes the page shorter, and back", async () => {
  const page = await shown(
    `<button onclick="const b=document.getElementById('b');b.hidden=!b.hidden">Switch</button><div id="b" style="height:2000px">Before</div><div style="height:300px">After</div>`,
  )
  const tall = await heightOf(page)
  expect(tall).toBeGreaterThan(2300)
  await press(page)
  expect(await heightOf(page)).toBe(tall - 2000)
  for (const at of [tall, tall - 2000, tall]) {
    await page.press("Enter")
    await settled(page)
    expect(await heightOf(page)).toBe(at)
  }
})

inBrowser("a page drawn outside the normal flow settles on what it needs", async () => {
  const page = await shown('<div style="position:absolute;top:1500px;height:200px">Low</div>')
  expect(await heightOf(page)).toBe(1700)
  expect(await layouts(page)).toBeLessThan(12)
})

inBrowser("the page says its headings, those that are shown", async () => {
  const page = await shown("<h1>Refunds</h1><h2 hidden>Not shown</h2><h2>How it works</h2>")
  const layout = (await last(page, "layout")) as { headings: { text: string; level: number }[] }
  expect(layout.headings.map(({ text, level }) => [level, text])).toEqual([
    [1, "Refunds"],
    [2, "How it works"],
  ])
})

inBrowser("a part opens the code it names when the change holds that file", async () => {
  const page = await shown(
    '<p data-ql-code="src/gone.ts">Old</p><div style="height:300px"></div><figure data-ql-code="src/usage.tsx"><button>Built</button><p>Usage</p></figure>',
  )
  const layout = (await last(page, "layout")) as { code: { path: string; top: number }[] }
  expect(layout.code.map(({ path }) => path)).toEqual(["src/gone.ts", "src/usage.tsx"])
  expect(layout.code[1]?.top).toBeGreaterThan(300)
  // The file that is no part of the change is never reached: the known one is the first stop.
  await press(page)
  expect(await last(page, "code")).toMatchObject({ path: "src/usage.tsx" })
  // A control inside the part keeps its own click.
  await page.press("Tab")
  await page.press("Enter")
  await settled(page)
  expect(await page.evaluate<number>("window.said.filter((m) => m.kind === 'code').length")).toBe(1)
})

inBrowser(
  "a chosen heading takes the focus where it stands, and Tab goes on after it",
  async () => {
    const part = (file: string) => `<figure data-ql-code="src/${file}">Part</figure>`
    const page = await shown(
      `<h1>Refunds</h1>${part("usage.tsx")}<h2 hidden>Not shown</h2><div style="height:1400px"></div><h2>How it works</h2>${part("later.ts")}`,
    )
    await page.evaluate("document.querySelector('iframe').focus({ preventScroll: true })")
    await page.evaluate("window.tell({ kind: 'heading', at: 1 })")
    await settled(page)
    // The App has scrolled there already: the focus moves nothing.
    expect(await page.evaluate<number>("scrollY")).toBe(0)
    await page.press("Tab")
    await page.press("Enter")
    await page.waitFor("window.said.some((m) => m.kind === 'code')")
    expect(await last(page, "code")).toMatchObject({ path: "src/later.ts" })
  },
)

inBrowser("saved comments are found again after a redraw, by id, words, or section", async () => {
  const page = await shown(
    `<section id="how" data-screen-label="How it works"><div style="height:400px"></div><h2>Moved down</h2><p class="lead">The retry waits two seconds before it asks again.</p><button id="pay">Pay now</button><div hidden><p>Before the change</p></div></section>`,
  )
  await page.evaluate(
    `window.tell({ kind: "locate", places: ${JSON.stringify([
      { key: "id", y: 10, target: { id: "pay", text: "Pay €29", selector: "#pay" } },
      { key: "words", y: 10, target: { tag: "h2", selector: "h2", text: "Moved down" } },
      { key: "quote", y: 10, quote: "waits two seconds" },
      { key: "hidden", y: 10, target: { tag: "p", selector: "p", text: "Before the change" } },
      { key: "section", y: 10, section: "How it works", target: { tag: "td", text: "Gone cell" } },
      { key: "gone", y: 10, section: "Old part", target: { tag: "td", text: "Gone cell" } },
    ])} })`,
  )
  await page.waitFor("window.said.some((m) => m.kind === 'located')")
  const { places } = (await last(page, "located")) as unknown as {
    places: { key: string; how: string; y?: number; hidden?: true }[]
  }
  expect(places.map(({ key, how }) => [key, how])).toEqual([
    ["id", "element"],
    ["words", "element"],
    ["quote", "element"],
    ["hidden", "element"],
    ["section", "section"],
    ["gone", "gone"],
  ])
  expect(places[1]?.y).toBeGreaterThan(400)
  expect(places[3]?.hidden).toBe(true)
  expect(places[4]?.y).toBe(0)
})
