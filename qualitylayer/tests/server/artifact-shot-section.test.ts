import { expect, test } from "bun:test"
import { findChrome, renderArtifacts } from "../../src/server/render.ts"

const chrome = findChrome((name) => process.env[name])

test.skipIf(chrome === null)(
  "artifact shots render the requested URL state before capturing",
  async () => {
    if (!chrome) throw new Error("no Chrome")
    let rendered = ""
    const [shot] = await renderArtifacts(chrome, [
      {
        html: '<!doctype html><html><body><h1 id="state">Default</h1><script>document.querySelector("#state").textContent=new URLSearchParams(location.search).get("state") || "Default";</script></body></html>',
        spec: {
          width: 400,
          theme: "light",
          query: "state=Events",
          onRendered: (html) => {
            rendered = html
          },
        },
      },
    ])
    expect(shot instanceof Uint8Array).toBe(true)
    expect(rendered).toContain('<h1 id="state">Events</h1>')
  },
)

/** The width of a PNG, from its IHDR chunk. */
const pngWidth = (png: Uint8Array) => new DataView(png.buffer, png.byteOffset).getUint32(16)
const pngHeight = (png: Uint8Array) => new DataView(png.buffer, png.byteOffset).getUint32(20)

const tabs = `<nav role="tablist">
  <button role="tab" aria-controls="one" aria-selected="true">One</button>
  <button role="tab" aria-controls="two" aria-selected="false">Two</button>
</nav>
<section id="one" role="tabpanel" data-screen-label="One" style="height:120px">first</section>
<section id="two" role="tabpanel" data-screen-label="Two" style="height:300px" hidden>second</section>
<script>
  for (const tab of document.querySelectorAll('[role="tab"]')) tab.addEventListener("click", () => {
    for (const other of document.querySelectorAll('[role="tab"]')) {
      document.getElementById(other.getAttribute("aria-controls")).hidden = other !== tab
    }
  })
</script>`

test.skipIf(chrome === null)(
  "artifact shots wait for declared mounted content, decode lazy section images and refuse a clipped origin",
  async () => {
    if (chrome === null) throw new Error("no Chrome")
    let ready = "",
      lazy = ""
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><rect width="100" height="80" fill="blue"/></svg>',
    ).toString("base64")
    const results = await renderArtifacts(chrome, [
      {
        html: '<!doctype html><html><head><meta name="ql:ready-selector" content="#mounted"></head><body><p>Loading</p><script>setTimeout(()=>{document.body.innerHTML="<h1 id=mounted>Ready page</h1>"},700)</script></body></html>',
        spec: {
          width: 400,
          theme: "light",
          onRendered: (html) => {
            ready = html
          },
        },
      },
      {
        html: `<!doctype html><html><body><div style="height:20000px"></div><section id="lazy" style="height:80px"><img width="100" height="80" loading="lazy" src="data:image/svg+xml;base64,${svg}"></section><script>document.querySelector('img').addEventListener('load',function(){this.dataset.loaded='true'})</script></body></html>`,
        spec: {
          width: 400,
          theme: "light",
          section: "lazy",
          onRendered: (html) => {
            lazy = html
          },
        },
      },
      {
        html: '<div id="clipped" style="position:absolute;left:-30px;top:0;width:200px;height:100px">A cut edge</div>',
        spec: { width: 400, theme: "light", section: "clipped" },
      },
    ])
    expect(results[0]).toBeInstanceOf(Uint8Array)
    expect(ready).toContain('id="mounted"')
    expect(ready).toContain("Ready page")
    expect(results[1]).toBeInstanceOf(Uint8Array)
    expect(lazy).toContain('data-loaded="true"')
    expect(pngHeight(results[1] as Uint8Array)).toBe(80)
    expect(results[2]).toBeInstanceOf(Error)
    expect((results[2] as Error).message).toContain("outside the page")
  },
)

test.skipIf(chrome === null)(
  "a shot of a part behind a tab selects the tab first, and a part that stays hidden is named",
  async () => {
    if (chrome === null) throw new Error("no Chrome")
    const [behindTab, unhidden, stuck] = await renderArtifacts(chrome, [
      { html: tabs, spec: { width: 400, theme: "light", section: "Two" } },
      {
        html: '<div hidden><p id="note" style="height:80px">note</p></div>',
        spec: { width: 400, theme: "light", section: "note" },
      },
      {
        html: '<p id="gone" style="display:none">gone</p>',
        spec: { width: 400, theme: "light", section: "gone" },
      },
    ])
    expect(behindTab).toBeInstanceOf(Uint8Array)
    expect(pngHeight(behindTab as Uint8Array)).toBe(300)
    expect(pngWidth(behindTab as Uint8Array)).toBeGreaterThan(1)
    expect(unhidden).toBeInstanceOf(Uint8Array)
    expect(pngHeight(unhidden as Uint8Array)).toBe(80)
    expect(stuck).toBeInstanceOf(Error)
    expect((stuck as Error).message).toContain('part "gone" is hidden')
  },
)
