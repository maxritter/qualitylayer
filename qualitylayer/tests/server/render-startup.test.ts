import { afterAll, expect, test } from "bun:test"
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { findChrome, renderArtifacts } from "../../src/server/render.ts"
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
