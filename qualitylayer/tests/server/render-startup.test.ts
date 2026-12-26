import { afterAll, expect, test } from "bun:test"
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  findChrome,
  openRenders,
  renderArtifacts,
  stopRenderBrowsers,
} from "../../src/server/render.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"

const root = mkdtempSync(join(tmpdir(), "ql-render-startup-"))
afterAll(() => rmSync(root, { recursive: true, force: true }))

test("an early browser exit reports bounded diagnostics and releases the startup deadline", async () => {
  const browser = fakeExecutable(
    root,
    "denied-browser",
    'console.error("x".repeat(8192) + "fixture browser access denied"); process.exit(42)',
  )
  const runner = join(root, "renderer.ts")
  await Bun.write(
    runner,
    `import { renderArtifacts } from ${JSON.stringify(join(import.meta.dir, "../../src/server/render.ts"))}
try { await renderArtifacts(${JSON.stringify(browser)}, [{html:"<h1>Test</h1>",spec:{width:390,theme:"light"}}]); throw new Error("Browser failure was accepted") }
catch(error) { console.log(JSON.stringify({message:error.message})) }
`,
  )
  const child = Bun.spawn([process.execPath, runner], {
    env: { ...process.env, TMPDIR: root },
    stdout: "pipe",
    stderr: "pipe",
  })
  const stdout = new Response(child.stdout).text()
  const stderr = new Response(child.stderr).text()
  let deadline: ReturnType<typeof setTimeout> | undefined
  try {
    const code = await Promise.race([
      child.exited,
      new Promise<never>((_, reject) => {
        deadline = setTimeout(
          () => reject(new Error("Failed renderer kept its startup deadline alive")),
          3000,
        )
      }),
    ])
    expect(code).toBe(0)
    const result = JSON.parse(await stdout) as { message: string }
    expect(result.message).toContain("exit 42")
    expect(result.message).toContain("fixture browser access denied")
    expect(result.message.length).toBeLessThan(4400)
    expect(await stderr).toBe("")
    expect(readdirSync(root).filter((name) => name.startsWith("ql-artifact-chrome-"))).toEqual([])
  } finally {
    clearTimeout(deadline)
    if (child.exitCode === null) child.kill("SIGTERM")
    await child.exited
  }
})

test("a server that stopped draws nothing more; another one, and what follows a stop, does", async () => {
  const page = [{ html: "<h1>Test</h1>", spec: { width: 390, theme: "light" as const } }]
  const draw = () => renderArtifacts(join(root, "no-such-browser"), page)
  const first = openRenders()
  await first()
  await expect(draw()).rejects.toThrow("QualityLayer is stopping")
  openRenders()
  await expect(draw()).rejects.toThrow("no-such-browser")
  await first()
  await expect(draw()).rejects.toThrow("no-such-browser")
  await stopRenderBrowsers()
  await expect(draw()).rejects.toThrow("no-such-browser")
})

const chrome = findChrome((name) => process.env[name])

/** A browser killed at its first `kills` starts; after that it is the real one. */
function killedAtStart(name: string, kills: number) {
  const path = join(root, name)
  const starts = join(root, `${name}-starts`)
  writeFileSync(
    path,
    `#!/bin/sh
echo start >> '${starts}'
[ "$(wc -l < '${starts}')" -le ${kills} ] && kill -9 $$
exec '${chrome}' "$@"
`,
    { mode: 0o755 },
  )
  return { path, starts: async () => (await Bun.file(starts).text()).trim().split("\n").length }
}

test.skipIf(chrome === null || process.platform === "win32")(
  "a browser killed while it starts is started once more, and only once",
  async () => {
    const page = [{ html: "<h1>Test</h1>", spec: { width: 390, theme: "light" as const } }]
    const once = killedAtStart("killed-once", 1)
    const [picture] = await renderArtifacts(once.path, page)
    expect(picture).toBeInstanceOf(Uint8Array)
    expect(await once.starts()).toBe(2)
    const always = killedAtStart("killed-always", 9)
    await expect(renderArtifacts(always.path, page)).rejects.toThrow("SIGKILL")
    expect(await always.starts()).toBe(2)
  },
)

/** A server that draws a page when it is told to stop: it ends its renders, then itself. */
async function stopWhileDrawing(browser: string, html: string, drawing: () => Promise<boolean>) {
  const home = mkdtempSync(join(root, "stops-"))
  const server = join(home, "server.ts")
  await Bun.write(
    server,
    `import { renderArtifacts, stopRenderBrowsers } from ${JSON.stringify(join(import.meta.dir, "../../src/server/render.ts"))}
process.once("SIGTERM", async () => { await stopRenderBrowsers(); process.exit(0) })
await renderArtifacts(${JSON.stringify(browser)}, [{html:${JSON.stringify(html)},spec:{width:390,theme:"light"}}]).catch(() => {})
`,
  )
  const child = Bun.spawn([process.execPath, server], {
    env: { ...process.env, TMPDIR: home },
    stdout: "ignore",
    stderr: "ignore",
  })
  try {
    while (!(await drawing())) await Bun.sleep(20)
    child.kill("SIGTERM")
    expect(await child.exited).toBe(0)
  } finally {
    child.kill("SIGKILL")
  }
  return readdirSync(home).filter((name) => name.startsWith("ql-artifact-chrome-"))
}

test.skipIf(process.platform === "win32")(
  "a server that stops while its browser starts leaves no browser folder",
  async () => {
    const started = join(root, "slow-starts")
    const slow = join(root, "slow")
    writeFileSync(slow, `#!/bin/sh\necho start >> '${started}'\nexec sleep 60\n`, { mode: 0o755 })
    expect(await stopWhileDrawing(slow, "<h1>Test</h1>", () => Bun.file(started).exists())).toEqual(
      [],
    )
  },
)

test.skipIf(chrome === null || process.platform === "win32")(
  "a server that stops while a page is drawn leaves no browser folder",
  async () => {
    const reached = join(root, "reached")
    const wrapper = join(root, "real-browser")
    // The page never settles, so the stop always meets a drawing under way.
    writeFileSync(
      wrapper,
      `#!/bin/sh\n(sleep 2; echo up > '${reached}') &\nexec '${chrome}' "$@"\n`,
      { mode: 0o755 },
    )
    const busy = "<h1>Test</h1><script>for(;;){}</script>"
    expect(await stopWhileDrawing(wrapper, busy, () => Bun.file(reached).exists())).toEqual([])
  },
)
