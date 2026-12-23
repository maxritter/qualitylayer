// An interactive artifact is exported as the App shows it: it draws itself, answers clicks and still
// reaches no network. Before 16.0.0 its scripts were cut out, and a page they draw came out nearly empty.
import { afterAll, expect, test } from "bun:test"
import { STORAGE_STAND_IN } from "../../src/core/artifact/pack-assets.ts"
import type { ExportPage } from "../../src/core/export/types.ts"
import type { Ctx } from "../../src/ctx.ts"
import { withBridge } from "../../src/server/artifact-bridge.ts"
import { designBodies } from "../../src/server/export-design.ts"
import { exportFile } from "../../src/server/export-files.ts"
import { htmlDocument } from "../../src/server/export-files-html.ts"
import { stopRenderBrowsers } from "../../src/server/render.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"

const chrome = findChrome()
const ctx = { env: { get: () => undefined } } as unknown as Ctx
afterAll(stopRenderBrowsers)

const COUNTER = `<!doctype html><html><head><title>Counter</title></head><body><div id="root"><p>Loading</p></div><script>
  document.getElementById("root").innerHTML = '<button id="add">Add</button><output id="n">0</output>';
  document.getElementById("add").onclick = () => { document.getElementById("n").textContent++ };
</script></body></html>`

/** The page as the App hands it over: with its bridge. */
const page = (title: string, html: string, extra: Partial<ExportPage> = {}): ExportPage => ({
  title,
  html: withBridge(
    html.replace(/^<!doctype[^>]*>/i, (d) => `${d}<script>${STORAGE_STAND_IN}</script>`),
  ),
  width: 800,
  ...extra,
})

async function html(pages: ExportPage[]): Promise<string> {
  const result = await exportFile(ctx, { format: "html", title: "Demo", name: "demo", pages })
  if (!result.ok) throw Error(result.error.message)
  expect(result.data.warning).toBeUndefined()
  return Buffer.from(result.data.base64, "base64").toString()
}

test("one page is the file itself, with the no-network policy and without the App's bridge", async () => {
  const file = await html([page("Counter", COUNTER)])
  expect(file).toContain(`document.getElementById("add").onclick`)
  expect(file).toContain("default-src 'none'")
  expect(file).not.toContain("ql:artifact")
  expect(file).not.toContain("defineProperty")
  // It has one look only, so no switch promises a second.
  expect(file).not.toContain("data-ql-theme-toggle")
})

test("a selected part leaves alone; the only part of a page is the whole page", async () => {
  const parts = (names: string[]) =>
    `<!doctype html><body>${names.map((n) => `<section id="${n}" data-screen-label="${n}"><h2>${n}</h2></section>`).join("")}<script>void 0</script></body>`
  expect(await html([page("Only", parts(["Answers"]), { section: "Answers" })])).toContain("void 0")
  if (chrome === null) return
  const one = await html([page("Two", parts(["Shown", "Private"]), { section: "Shown" })])
  expect(one).toContain("<h2>Shown</h2>")
  expect(one).not.toContain("Private")
  expect(one).not.toMatch(/<script[\s>]/i)
})

test.skipIf(chrome === null)(
  "the exported file works in a browser, alone and with its other pages",
  async () => {
    let called = 0
    const alone = await html([
      page(
        "Counter",
        COUNTER.replace(
          "<script>",
          '<script>fetch("/called").catch(() => { window.refused = true });',
        ),
      ),
    ])
    const linked = `<!doctype html><html><body><a href="counter.html#n">Counter</a><script>setTimeout(() => document.querySelector("a").click(), 300)</script></body></html>`
    const both = await html([
      page("Start", linked, { file: "index.html" }),
      page("Counter & more", COUNTER, { file: "counter.html" }),
    ])
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname
        if (path === "/called") called++
        return new Response(path === "/both" ? both : alone, {
          headers: { "content-type": "text/html; charset=utf-8" },
        })
      },
    })
    const browser = await launchChrome(chrome as string)
    try {
      const one = await browser.open(`http://127.0.0.1:${server.port}/alone`)
      await one.waitFor("window.refused === true")
      await one.click("#add")
      await one.click("#add")
      expect(await one.evaluate<string>("document.querySelector('#n').textContent")).toBe("2")
      expect(called).toBe(0)

      const tabs = await browser.open(`http://127.0.0.1:${server.port}/both`)
      const chosen = "document.querySelector('[role=tab][aria-selected=true]').textContent"
      await tabs.waitFor("document.querySelectorAll('[role=tab]').length === 2")
      // Each frame opens in standards mode and has storage, which its sandbox denies it.
      expect(both.match(/<!doctype html><meta[^>]*><script>\(function \(\) \{/gi)).toHaveLength(2)
      // The first page's own link opens the second page.
      await tabs.waitFor(`${chosen} === "Counter & more"`)
      expect(
        await tabs.evaluate<string>(
          "[...document.querySelectorAll('iframe')].map(f => f.hidden).join()",
        ),
      ).toBe("true,false")
      await tabs.click("[role=tab]")
      expect(await tabs.evaluate<string>(chosen)).toBe("Start")
    } finally {
      await browser.close()
      server.stop(true)
    }
  },
  60_000,
)

/** Opens exported files in one browser; `run` gets the page of each. */
async function opened(
  files: string[],
  run: (
    pages: Awaited<ReturnType<Awaited<ReturnType<typeof launchChrome>>["open"]>>[],
  ) => Promise<void>,
  onRequest: (path: string) => void = () => {},
) {
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname
      const file = files[Number(path.slice(1))]
      if (file === undefined || path === "/") onRequest(path)
      return new Response(file ?? "", { headers: { "content-type": "text/html; charset=utf-8" } })
    },
  })
  const browser = await launchChrome(chrome as string)
  try {
    const pages = []
    for (const i of files.keys())
      pages.push(await browser.open(`http://127.0.0.1:${server.port}/${i}`))
    await run(pages)
  } finally {
    await browser.close()
    server.stop(true)
  }
}

/** What a page of a several-page file says about itself, since its frame is closed to the outside. */
const REPORT = (what: string) =>
  `<script>const say=()=>parent.postMessage({said:${what}},"*");addEventListener("scroll",say);addEventListener("load",say);setInterval(say,100)</script>`
const HEARD = `window.said=[];addEventListener("message",e=>{if(e.data&&e.data.said!==undefined){const i=[...document.querySelectorAll("iframe")].findIndex(f=>f.contentWindow===e.source);window.said[i]=e.data.said}});1`

test.skipIf(!chrome)(
  "a page behind another tab is drawn at its size, and links reach their section",
  async () => {
    const tall =
      '<div style="height:3000px"></div><h2 id="down">Down</h2><div style="height:2000px"></div>'
    const first = `<!doctype html><html><body><a id="here" href="#down">Here</a> <a id="there" href="two.html#down">There</a>${tall}${REPORT("scrollY")}<script>addEventListener("message",e=>{if(e.data&&e.data.press)document.getElementById(e.data.press).click()})</script></body></html>`
    const second = `<!doctype html><html><body>${tall}<script>const width=document.documentElement.clientWidth</script>${REPORT("[width,scrollY]")}</body></html>`
    const file = await html([
      page("One", first, { file: "one.html" }),
      page("Two", second, { file: "two.html" }),
    ])
    await opened([file], async ([tabs]) => {
      if (!tabs) throw Error("no page")
      await tabs.evaluate(HEARD)
      await tabs.waitFor("Array.isArray(window.said[1]) && window.said[1][0] > 300")
      const press = (id: string) =>
        `document.querySelector("iframe").contentWindow.postMessage({press:"${id}"},"*");1`
      await tabs.evaluate(press("here"))
      await tabs.waitFor("window.said[0] > 2000")
      await tabs.evaluate(press("there"))
      await tabs.waitFor(
        "document.querySelector('[role=tab][aria-selected=true]').textContent === 'Two' && window.said[1][1] > 2000",
      )
    })
  },
  60_000,
)

test.skipIf(!chrome)(
  "the switch turns a page dark that uses the dark class, and a form sends nothing",
  async () => {
    const byClass = await html([
      page(
        "Class",
        `<!doctype html><html><head><style>:root{--b:rgb(255,255,255)}.dark{--b:rgb(0,0,0)}body{background:var(--b)}</style></head><body><form action="/sent"><input name="email" value="a@b.c"><button id="save">Save</button></form><script>1</script></body></html>`,
      ),
    ])
    const sent: string[] = []
    await opened(
      [byClass],
      async ([one]) => {
        if (!one) throw Error("no page")
        await one.waitFor("document.querySelector('[data-ql-theme-toggle]') !== null")
        const back = "getComputedStyle(document.body).backgroundColor"
        const before = await one.evaluate<string>(back)
        await one.click("[data-ql-theme-toggle]")
        expect([before, await one.evaluate<string>(back)].sort()).toEqual([
          "rgb(0, 0, 0)",
          "rgb(255, 255, 255)",
        ])
        await one.click("#save")
        expect(await one.evaluate<string>("location.pathname + location.search")).toBe("/0")
      },
      (path) => sent.push(path),
    )
    expect(sent.filter((path) => path === "/sent")).toEqual([])
  },
  60_000,
)

test("a switch comes only with a dark look the page leaves to others", async () => {
  const body = "<body><p>Hi</p><script>1</script></body></html>"
  const styled = (css: string, more = "") =>
    `<!doctype html><html><head><style>${css}</style></head>${body.replace("1</script>", `${more}</script>`)}`
  const has = async (source: string) =>
    (await html([page("Page", source)])).includes("data-ql-theme-toggle")
  expect(await has(styled("[data-theme=dark] p{color:red}"))).toBe(true)
  expect(await has(styled(".dark{--b:#000}"))).toBe(true)
  // A dark band is no theme, and a page with its own button keeps the say.
  expect(await has(styled(".dark{background:#111;padding:60px}"))).toBe(false)
  expect(
    await has(styled(".dark{--b:#000}", 'x.onclick=()=>document.body.classList.toggle("dark")')),
  ).toBe(false)
  expect(
    await has(
      styled(
        "[data-theme=dark] p{color:red}",
        'addEventListener("ql:artifact-mode",e=>{document.documentElement.dataset.theme=e.detail.theme})',
      ),
    ),
  ).toBe(true)
})

test("a page that only follows the system gets no switch, and a script's text is not the page's end", async () => {
  const system = await html([
    page(
      "System",
      "<!doctype html><html><head><style>@media (prefers-color-scheme:dark){body{background:#000}}</style></head><body><p>Hi</p><script>1</script></body></html>",
    ),
  ])
  expect(system).not.toContain("data-ql-theme-toggle")
  const open = `<!doctype html><style>[data-theme=dark] p{color:red}</style><p id="p">x</p><script>const s = "<b></body>"; p.textContent = s.length</script>`
  const file = await html([page("Open", open)])
  expect(file).toContain(`const s = "<b></body>"; p.textContent = s.length</script>`)
  expect(file.indexOf("data-ql-theme-toggle")).toBeGreaterThan(file.indexOf("s.length</script>"))
  const turkish = await html([
    page(
      "City",
      `<!doctype html><html><head><style>[data-theme=dark] p{color:red}</style></head><body><p>${"İstanbul ".repeat(9)}</p><script>1</script></body></html>`,
    ),
  ])
  expect(turkish).toMatch(/<\/script><\/body><\/html>$/)
})

test.skipIf(!chrome)(
  "a PDF takes a long page with a script, and the styles a script added",
  async () => {
    const bodies = async (source: string) => {
      const input = {
        format: "pdf" as const,
        title: "Demo",
        name: "demo",
        pages: [page("Page", source)],
      }
      return designBodies(ctx, input, [])
    }
    const long = `<!doctype html><html><body>${"<p style='height:100px'>Line</p>".repeat(200)}<script>1</script></body></html>`
    const drawn = await bodies(long)
    expect(drawn.warning).toBeUndefined()
    expect(drawn.bodies.match(/Line/g)).toHaveLength(200)
    const styled = await bodies(
      `<!doctype html><html><head><style id="s"></style></head><body><div id="r"></div><script>s.sheet.insertRule(".a{padding:41px}");const more=new CSSStyleSheet();more.replaceSync(".a{margin:43px}");document.adoptedStyleSheets=[more];r.innerHTML='<p class="a">Hello</p>'</script></body></html>`,
    )
    expect(styled.bodies).toMatch(/padding:\s*41px/)
    expect(styled.bodies).toMatch(/margin:\s*43px/)
    expect(styled.bodies).toContain("Hello")
    await expect(
      bodies(long.replace("<script>", "<canvas width=9 height=9></canvas><script>")),
    ).rejects.toThrow("too large")
  },
  60_000,
)

test.skipIf(!chrome)(
  "beside other pages, one that asks the system keeps its own colours",
  async () => {
    const source = (more: string) =>
      `<!doctype html><html><head><style>:root{color-scheme:dark}body{background:#111}</style></head><body><p>Hi</p>${more}</body></html>`
    const report = REPORT("getComputedStyle(document.body).color")
    const file = await html([
      page("One", source(report)),
      page("Two", source("<script>1</script>")),
    ])
    await opened([file], async ([tabs]) => {
      if (!tabs) throw Error("no page")
      await tabs.evaluate(HEARD)
      await tabs.waitFor("window.said[0] === 'rgb(255, 255, 255)'")
    })
  },
  60_000,
)

test.skipIf(!chrome)(
  "a PDF looks like the page: root classes, nested rules, media and rules a script added",
  async () => {
    const styles: Record<string, string> = {
      root: '<html class="wide"><head><style>.app .a{color:rgb(1,0,0)}.wide .b{color:rgb(2,0,0)}.ink{color:rgb(3,0,0)}html.wide body .d{color:rgb(4,0,0)}</style></head><body class="app ink" style="letter-spacing:3px">',
      nested:
        "<html><head><style>.w{.a{color:rgb(1,0,0)}&.x .b{color:rgb(2,0,0)}}</style></head><body>",
      media:
        '<html><head><style media="(prefers-color-scheme: dark)">.a{color:rgb(9,9,9)}</style><style id="off">.b{color:rgb(9,9,9)}</style><script>addEventListener("load",()=>{off.disabled=true})</script></head><body>',
      added:
        '<html><head><style id="s">.a{border:4px solid var(--l,rgb(5,0,0));border-left:1px solid rgb(6,0,0)}.b{color:rgb(1,0,0)}</style><script>addEventListener("load",()=>{s.sheet.insertRule("@keyframes k{to{opacity:1}}",2);s.sheet.insertRule(".b{color:rgb(9,9,9)}")})</script></head><body>',
    }
    const content =
      '<div class="w x"><p class="a">A</p><p class="b">B</p><p class="c">C</p><p class="d">D</p></div><script>1</script></body></html>'
    const look = `JSON.stringify(["a","b","c","d"].map(n=>{const c=getComputedStyle(document.querySelector("."+n));return [c.color,c.borderTopWidth,c.borderTopColor,c.borderLeftWidth,c.letterSpacing]}))`
    for (const [name, head] of Object.entries(styles)) {
      const source = `<!doctype html>${head}${content}`
      const { bodies } = await designBodies(
        ctx,
        { format: "pdf", title: "Demo", name: "demo", pages: [page("Page", source)] },
        [],
      )
      await opened([source, htmlDocument("Demo", bodies)], async ([shown, printed]) => {
        if (!shown || !printed) throw Error("no page")
        for (const one of [shown, printed])
          await one.waitFor(
            "document.readyState === 'complete' && document.querySelector('.d') !== null",
          )
        const plain = (value: string) => value.replaceAll("rgb(0, 0, 0)", "rgb(23, 23, 23)")
        expect({ name, look: plain(await printed.evaluate<string>(look)) }).toEqual({
          name,
          look: plain(await shown.evaluate<string>(look)),
        })
      })
    }
  },
  60_000,
)
