import { expect, test } from "bun:test"
import { inflateSync } from "node:zlib"
import { findChrome, renderArtifacts, type ShotDiagnostics } from "../../src/server/render.ts"

const chrome = findChrome((name) => process.env[name])

/** One pixel of an 8-bit RGB or RGBA PNG, as [r, g, b]. */
function pixel(png: Uint8Array, x: number, y: number): [number, number, number] {
  const view = new DataView(png.buffer, png.byteOffset)
  const width = view.getUint32(16)
  const channels = png[25] === 6 ? 4 : 3
  const chunks: Uint8Array[] = []
  for (let at = 8; at < png.length; ) {
    const size = view.getUint32(at)
    if (String.fromCharCode(...png.slice(at + 4, at + 8)) === "IDAT")
      chunks.push(png.slice(at + 8, at + 8 + size))
    at += size + 12
  }
  const raw = inflateSync(Buffer.concat(chunks))
  const stride = width * channels
  const rows: Uint8Array[] = []
  for (let row = 0; row <= y; row++) {
    const filter = raw[row * (stride + 1)] as number
    const line = Uint8Array.from(raw.subarray(row * (stride + 1) + 1, (row + 1) * (stride + 1)))
    const above = rows[row - 1] ?? new Uint8Array(stride)
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? (line[i - channels] as number) : 0
      const up = above[i] as number
      const corner = i >= channels ? (above[i - channels] as number) : 0
      const predictor = [
        0,
        left,
        up,
        (left + up) >> 1,
        (() => {
          const p = left + up - corner
          const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)]
          return a <= b && a <= c ? left : b <= c ? up : corner
        })(),
      ][filter] as number
      line[i] = ((line[i] as number) + predictor) & 255
    }
    rows.push(line)
  }
  const line = rows[y] as Uint8Array
  return [
    line[x * channels] as number,
    line[x * channels + 1] as number,
    line[x * channels + 2] as number,
  ]
}

const darkOnly = `<!doctype html><html lang="en"><head><title>t</title><style>
  body { margin: 0; min-height: 100vh; background: #fff }
  html[data-theme=dark] body { background: #101820 }
</style></head><body><p>Themed only by data-theme</p></body></html>`

test.skipIf(chrome === null)(
  "an artifact is drawn dark when only its data-theme says so, and light otherwise",
  async () => {
    if (chrome === null) throw new Error("no Chrome")
    const [light, dark] = await renderArtifacts(chrome, [
      { html: darkOnly, spec: { width: 400, theme: "light" } },
      { html: darkOnly, spec: { width: 400, theme: "dark" } },
    ])
    expect(light).toBeInstanceOf(Uint8Array)
    expect(dark).toBeInstanceOf(Uint8Array)
    expect(pixel(light as Uint8Array, 300, 300)).toEqual([255, 255, 255])
    expect(pixel(dark as Uint8Array, 300, 300)).toEqual([0x10, 0x18, 0x20])
  },
)

test.skipIf(chrome === null)(
  "a shot reports the page's runtime errors, console errors and blocked requests, once per shot",
  async () => {
    if (chrome === null) throw new Error("no Chrome")
    const seen: ShotDiagnostics[][] = [[], [], [], []]
    const [broken, clean, missing, remote] = await renderArtifacts(chrome, [
      {
        html: '<!doctype html><html><body><h1>Broken</h1><link rel="stylesheet" href="https://example.com/remote.css"><script>console.error("loud", 3); fetch("https://example.com/data.json").catch(() => {})</script><script>throw new Error("boom")</script></body></html>',
        spec: { width: 400, theme: "light", onDiagnostics: (d) => seen[0]?.push(d) },
      },
      {
        html: "<!doctype html><html><body><h1>Fine</h1><script>console.log('quiet')</script></body></html>",
        spec: { width: 400, theme: "light", onDiagnostics: (d) => seen[1]?.push(d) },
      },
      {
        html: "<!doctype html><html><body><h1>Fine</h1><script>throw new Error('before the failure')</script></body></html>",
        spec: {
          width: 400,
          theme: "light",
          section: "nothing",
          onDiagnostics: (d) => seen[2]?.push(d),
        },
      },
      {
        // A remote picture cannot be decoded, so the shot fails; the refused URL is still reported.
        html: '<!doctype html><html><body><img alt="" width="40" height="40" src="https://example.com/remote.png"></body></html>',
        spec: { width: 400, theme: "light", onDiagnostics: (d) => seen[3]?.push(d) },
      },
    ])
    expect(broken).toBeInstanceOf(Uint8Array)
    expect(seen[0]).toHaveLength(1)
    const first = seen[0]?.[0] as ShotDiagnostics
    expect(first.errors.some((e) => e.includes("Error: boom"))).toBe(true)
    expect(first.errors.some((e) => e.includes("console.error: loud 3"))).toBe(true)
    expect(first.blocked.sort()).toEqual([
      "https://example.com/data.json",
      "https://example.com/remote.css",
    ])
    // A refused request is `blocked`, not also an error.
    expect(first.errors.some((e) => e.includes("ERR_BLOCKED_BY_CLIENT"))).toBe(false)
    expect(clean).toBeInstanceOf(Uint8Array)
    expect(seen[1]).toEqual([{ errors: [], blocked: [] }])
    expect(missing).toBeInstanceOf(Error)
    expect(seen[2]).toHaveLength(1)
    expect(seen[2]?.[0]?.errors.some((e) => e.includes("before the failure"))).toBe(true)
    expect(remote).toBeInstanceOf(Error)
    expect(seen[3]?.[0]?.blocked).toEqual(["https://example.com/remote.png"])
  },
)

test.skipIf(chrome === null)(
  "a page whose script reacts to its own changes is reported unresponsive; a quiet page is not",
  async () => {
    if (chrome === null) throw new Error("no Chrome")
    const seen: ShotDiagnostics[] = []
    // The observer rewrites what it observes, after the picture, like a draft script without a mark.
    // The renderer finishes the page's finite animations as its last step before the picture; the
    // loop starts 600 ms after that, inside the probe's settle time. A fixed delay from page load
    // began the loop before the picture on a slow macOS runner, and the render timed out instead.
    const looping =
      '<!doctype html><html><body><h1>Looping</h1><div id="box"></div><script>const box = document.getElementById("box"); box.animate([{ opacity: 1 }, { opacity: 1 }], { duration: 600000 }).finished.then(() => setTimeout(() => { new MutationObserver(() => box.replaceChildren(document.createElement("i"))).observe(box, { childList: true }); box.append(document.createElement("i")) }, 600))</script></body></html>'
    const quiet = "<!doctype html><html><body><h1>Quiet</h1></body></html>"
    const [stuck, fine] = await renderArtifacts(chrome, [
      {
        html: looping,
        spec: {
          width: 400,
          theme: "light",
          probeResponsive: true,
          onDiagnostics: (d) => seen.push(d),
        },
      },
      {
        html: quiet,
        spec: {
          width: 400,
          theme: "light",
          probeResponsive: true,
          onDiagnostics: (d) => seen.push(d),
        },
      },
    ])
    expect(stuck).toBeInstanceOf(Uint8Array)
    expect(fine).toBeInstanceOf(Uint8Array)
    expect(seen[0]?.unresponsive).toBe(true)
    expect(seen[1]).toEqual({ errors: [], blocked: [] })
  },
)
