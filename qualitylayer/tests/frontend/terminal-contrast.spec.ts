import { spawn } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { FIXTURE_LIFETIME } from "./fixtures.ts"

const ANSI_BANDS = [
  "\x1b[38;2;237;237;237;48;2;250;250;250mHHHHH MMMM 11111  󱇶 \u{10fffd}\x1b[0m\r\n",
  "\x1b[2;38;2;237;237;237;48;2;250;250;250mHHHHH MMMM 11111\x1b[0m\r\n",
  "\x1b[38;2;23;23;23;48;2;0;0;0mHHHHH MMMM 11111\x1b[0m\r\n",
  "\x1b[2;38;2;23;23;23;48;2;0;0;0mHHHHH MMMM 11111\x1b[0m\r\n",
  "\x1b[2;38;2;23;23;23;48;2;250;250;250mHHHHH MMMM 11111\x1b[0m\r\n",
  "\x1b[2;38;2;237;237;237;48;2;0;0;0mHHHHH MMMM 11111\x1b[0m\r\n",
  "\x1b[7;38;2;250;250;250;48;2;237;237;237mHHHHH MMMM 11111\x1b[0m\r\n",
  "\x1b[2;7;38;2;250;250;250;48;2;23;23;23mHHHHH MMMM 11111\x1b[0m \x1b[2;38;2;0;255;0;48;2;0;0;0mGGGGG\x1b[0m",
].join("")

async function rendererFixture() {
  const root = join(import.meta.dirname, "../..")
  const home = mkdtempSync(join(tmpdir(), "ql-terminal-contrast-"))
  const program = `
import {join} from 'node:path';
import {encodeFrame} from './src/core/run/protocol.ts';
import {TERMINAL_FONTS,terminalFontSource} from './src/ui/agent-window/fonts.ts';
const built=await Bun.build({entrypoints:['./src/ui/agent-window/xterm-view.ts'],target:'browser',format:'esm',minify:true,define:{'process.env.NODE_ENV':'"production"'}});
if(!built.success) throw Error('terminal fixture bundle did not build');
const js=await built.outputs.find(o=>o.path.endsWith('.js')).text();
const paletteBuild=await Bun.build({entrypoints:['./src/ui/runs-api.ts'],target:'browser',format:'esm',minify:true,define:{'process.env.NODE_ENV':'"production"'}});
if(!paletteBuild.success)throw Error('palette fixture bundle did not build');
const paletteJs=await paletteBuild.outputs.find(o=>o.path.endsWith('.js')).text();
const server=Bun.serve({hostname:'127.0.0.1',port:0,
  async fetch(req,server){
    const path=new URL(req.url).pathname;
    if(path==='/attach'&&server.upgrade(req))return;
    if(path==='/terminal.js')return new Response(js,{headers:{'Content-Type':'text/javascript'}});
    if(path==='/palette.js')return new Response(paletteJs,{headers:{'Content-Type':'text/javascript'}});
    const font=TERMINAL_FONTS.find(f=>path==='/terminal-fonts/'+f.file);
    if(font)return new Response(Bun.file(join(process.cwd(),terminalFontSource(font))));
    if(path!=='/')return new Response('Not found',{status:404});
    return new Response('<style>:root{--ql-text:#ededed;--ql-bg-sunken:#000000}body{margin:20px}#terminal{width:900px;height:260px}</style><button id="outside">Outside terminal</button><section id="terminal"></section>',{headers:{'Content-Type':'text/html'}});
  },websocket:{open(ws){
    ws.send(JSON.stringify({type:'viewer-state',generation:1,controller:true,canType:true,canResize:false,canStop:false,canTakeControl:true}));
    for(const frame of [
      {type:'replay-begin',epoch:1,cols:80,rows:8,kind:'rebuild',truncated:true,upTo:0},
      {type:'replay-chunk',epoch:1,data:new TextEncoder().encode(${JSON.stringify(ANSI_BANDS)})},
      {type:'replay-end',epoch:1},
    ])ws.send(encodeFrame(frame));
  },message(){throw Error('contrast fixture must not send PTY input or resize')}}});
console.log(JSON.stringify({base:server.url.origin}));
process.on('SIGTERM',()=>{server.stop(true);process.exit(0)});
process.on('SIGINT',()=>{server.stop(true);process.exit(0)});
`
  const child = spawn("bun", ["-e", FIXTURE_LIFETIME + program], {
    cwd: root,
    env: { ...process.env, HOME: home, QUALITYLAYER_HOME: join(home, ".qualitylayer") },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let stderr = ""
  child.stderr.on("data", (data) => {
    stderr += data
  })
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve))
  const ready = new Promise<string>((resolve, reject) => {
    let stdout = ""
    const timer = setTimeout(
      () => reject(Error(`contrast fixture startup timed out: ${stderr}`)),
      10000,
    )
    child.once("exit", (code) => {
      clearTimeout(timer)
      reject(Error(`contrast fixture exited ${code}: ${stderr}`))
    })
    child.stdout.on("data", (data) => {
      stdout += data
      if (stdout.includes("\n")) {
        clearTimeout(timer)
        resolve(JSON.parse(stdout.split("\n")[0] as string).base)
      }
    })
  })
  let base: string
  try {
    base = await ready
  } catch (cause) {
    if (child.exitCode === null) child.kill("SIGTERM")
    await exited
    rmSync(home, { recursive: true, force: true })
    throw cause
  }
  return {
    base,
    async stop() {
      if (child.exitCode === null) child.kill("SIGTERM")
      expect(await exited).toBe(0)
      rmSync(home, { recursive: true, force: true })
    },
  }
}

async function rowInk(page: Page, row: number, ratio: number, column = 0, cells = 15) {
  return page.evaluate(
    ({ row, ratio, column, cells }) => {
      const canvas = Array.from(
        document.querySelectorAll<HTMLCanvasElement>(".xterm-screen canvas"),
      ).find((c) => c.getContext("webgl2"))
      const gl = canvas?.getContext("webgl2")
      if (!canvas || !gl) throw Error("terminal WebGL pixels unavailable")
      const cellH = canvas.height / 8,
        cellW = canvas.width / 80
      const width = Math.floor(cellW * cells),
        height = Math.floor(cellH)
      const pixels = new Uint8Array(width * height * 4)
      gl.readPixels(
        Math.floor(cellW * column),
        canvas.height - Math.floor((row + 1) * cellH),
        width,
        height,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixels,
      )
      const counts = new Map<string, number>()
      for (let i = 0; i < pixels.length; i += 4) {
        const key = [pixels[i], pixels[i + 1], pixels[i + 2]].join(",")
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
      const bg = Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])[0]?.[0]
        .split(",")
        .map(Number)
      if (!bg) throw Error("missing terminal cell background")
      const lum = (rgb: number[]) =>
        rgb
          .map((c) => {
            const v = c / 255
            return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
          })
          .reduce((v, c, i) => v + c * ([0.2126, 0.7152, 0.0722][i] ?? 0), 0)
      const contrast = (rgb: number[]) => {
        const a = lum(rgb),
          b = lum(bg)
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
      }
      let ink = 0,
        max = 1
      const shape =
        cells === 1
          ? Array.from({ length: pixels.length / 4 }, (_, at) =>
              contrast([pixels[at * 4] ?? 0, pixels[at * 4 + 1] ?? 0, pixels[at * 4 + 2] ?? 0]) >=
              ratio
                ? "1"
                : "0",
            ).join("")
          : undefined
      const inkColors: number[][] = []
      for (const [rgb, count] of counts) {
        const value = contrast(rgb.split(",").map(Number))
        max = Math.max(max, value)
        if (value >= ratio) {
          ink += count
          inkColors.push(rgb.split(",").map(Number))
        }
      }
      return { ink, max, background: bg, inkColors, shape }
    },
    { row, ratio, column, cells },
  )
}

test("cached native light and dark ANSI bands remain readable through themes, dim and active/inactive selection", async ({
  page,
}, info) => {
  test.setTimeout(45000)
  const f = await rendererFixture()
  try {
    await page.route(
      (url) => url.origin !== f.base,
      (route) => route.abort(),
    )
    await page.goto(f.base)
    await page.evaluate(async () => {
      const path = "/terminal.js"
      const module = await import(path)
      const w = window as unknown as { terminal: ReturnType<typeof module.createXtermView> }
      w.terminal = module.createXtermView({
        url: "/attach",
        generation: 1,
        watching: false,
        resume: "fixture",
      })
      await w.terminal.mount(document.getElementById("terminal"))
    })
    await expect
      .poll(() => page.locator(".xterm-accessibility-tree").textContent())
      .toContain("HHHHH MMMM 11111")
    const fontLoaded = await page.evaluate(() =>
      [...document.fonts].some(
        (font) => font.family === "QualityLayer Terminal Nerd" && font.status === "loaded",
      ),
    )
    expect(fontLoaded).toBe(true)
    const themes = []
    for (const theme of [
      { foreground: "#ededed", background: "#000000", cursor: "#5da3e5" },
      { foreground: "#171717", background: "#fafafa", cursor: "#2076c5" },
    ]) {
      await page.evaluate(
        (theme) =>
          (window as unknown as { terminal: { setTheme(t: unknown): void } }).terminal.setTheme(
            theme,
          ),
        theme,
      )
      for (const row of [0, 2, 6])
        await expect
          .poll(async () => (await rowInk(page, row, 4.5)).ink, {
            message: "Normal native ANSI input/user-message text must draw at4.5 contrast",
          })
          .toBeGreaterThan(20)
      for (const row of [1, 3, 4, 5, 7])
        await expect
          .poll(async () => (await rowInk(page, row, 4.5)).ink, {
            message: "Dim ANSI text must also draw at 4.5 contrast",
          })
          .toBeGreaterThan(20)
      const missing = await rowInk(page, 0, 4.5, 21, 1)
      const branch = await rowInk(page, 0, 4.5, 17, 1)
      const cloud = await rowInk(page, 0, 4.5, 19, 1)
      for (const glyph of [branch, cloud]) {
        expect(glyph.ink).toBeGreaterThan(3)
        expect(glyph.shape).not.toBe(missing.shape)
      }
      expect(branch.shape).not.toBe(cloud.shape)
      const green = await rowInk(page, 7, 4.5, 17, 5)
      expect(green.ink).toBeGreaterThan(20)
      expect(green.inkColors.some(([r, g, b]) => (g ?? 0) > 1.5 * Math.max(r ?? 0, b ?? 0))).toBe(
        true,
      )
      themes.push({
        theme,
        normalLight: await rowInk(page, 0, 4.5),
        dimLight: await rowInk(page, 1, 4.5),
        normalDark: await rowInk(page, 2, 4.5),
        dimDark: await rowInk(page, 3, 4.5),
      })
    }
    const screen = await page.locator(".xterm-screen").boundingBox()
    if (!screen) throw Error("terminal selection geometry unavailable")
    await page.mouse.move(screen.x + 2, screen.y + screen.height / 8 / 2)
    await page.mouse.down()
    await page.mouse.move(screen.x + (screen.width / 80) * 14, screen.y + screen.height / 8 / 2, {
      steps: 10,
    })
    await page.mouse.up()
    await page.evaluate(() =>
      (window as unknown as { terminal: { focus(): void } }).terminal.focus(),
    )
    await expect(page.locator(".xterm-helper-textarea")).toBeFocused()
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as { terminal: { diagnostics(): { selectionLength: number } } }
            ).terminal.diagnostics().selectionLength,
        ),
      )
      .toBeGreaterThan(10)
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as { terminal: { diagnostics(): { connected: boolean } } }
            ).terminal.diagnostics().connected,
        ),
      )
      .toBe(true)
    await expect.poll(async () => (await rowInk(page, 0, 4.5)).ink).toBeGreaterThan(20)
    const focusedSelection = await rowInk(page, 0, 4.5)
    await page.getByRole("button", { name: "Outside terminal" }).click()
    // WebKit, like macOS, does not focus a button on click; move focus out of the terminal.
    await page.getByRole("button", { name: "Outside terminal" }).focus()
    await expect(page.getByRole("button", { name: "Outside terminal" })).toBeFocused()
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as { terminal: { diagnostics(): { selectionLength: number } } }
            ).terminal.diagnostics().selectionLength,
        ),
      )
      .toBeGreaterThan(10)
    await expect.poll(async () => (await rowInk(page, 0, 4.5)).ink).toBeGreaterThan(20)
    const readback = info.outputPath("native-ansi-pixel-readback.json")
    writeFileSync(
      readback,
      JSON.stringify(
        { themes, focusedSelection, inactiveSelection: await rowInk(page, 0, 4.5) },
        null,
        2,
      ),
    )
    await info.attach("native-ansi-pixel-readback", {
      path: readback,
      contentType: "application/json",
    })
    await page.screenshot({ path: info.outputPath("cached-native-ansi-contrast.png") })
  } finally {
    await f.stop()
  }
})
