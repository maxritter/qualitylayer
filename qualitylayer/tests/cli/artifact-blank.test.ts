// `artifact show` looks at the page in a browser. A browser or a page that does not answer must not
// hold the agent's command, and the reply says what is not known.

import { afterAll, expect, test } from "bun:test"
import { chmod, mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { blankNotice } from "../../src/cli/commands/artifact-blank.ts"
import { locateArtifact } from "../../src/cli/commands/artifact-shared.ts"
import { findChrome } from "../../src/server/render.ts"
import { withEnv } from "../helpers/shareWorld.ts"
import { cleanWorlds, unwrap, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

async function shown(script: string, env: (root: string) => Promise<Record<string, string>>) {
  const w = await world()
  await mkdir(join(w.cwd, "docs/artifacts"), { recursive: true })
  await writeFile(
    join(w.cwd, "docs/artifacts/tide.html"),
    `<!doctype html><html><head><title>Tide</title></head><body><h1>High water</h1>${script}</body></html>`,
  )
  const args = ["show", "tide", "--project", "--changed", "The tide"]
  const reply = unwrap(await artifactCmd(withEnv(w.ctx, await env(w.root)), args))
  return (reply as { message: string }).message
}

test.skipIf(process.platform === "win32")(
  "a browser that never answers is given up, and the reply says so",
  async () => {
    const message = await shown("", async (root) => {
      const browser = join(root, "silent-browser")
      await writeFile(browser, "#!/bin/sh\nexec sleep 300\n")
      await chmod(browser, 0o755)
      return { QUALITYLAYER_CHROME: browser }
    })
    expect(message).toContain("Chrome did not draw the page within")
    expect(message).toContain("artifact check tide --render")
  },
  30_000,
)

test.skipIf(findChrome((name) => process.env[name]) === null)(
  "a page whose script never ends is given up the same way",
  async () => {
    const message = await shown("<script>for (;;) {}</script>", async () => ({}))
    expect(message).toContain("whether it shows anything is not known")
  },
  30_000,
)

test("a command that has waited its time does not wait again for the second look", async () => {
  const w = await world()
  const html = "<html><body><h1>High water</h1></body></html>"
  await mkdir(join(w.cwd, "docs/artifacts"), { recursive: true })
  await writeFile(join(w.cwd, "docs/artifacts/tide.html"), html)
  const ctx = withEnv(w.ctx, { QUALITYLAYER_CHROME: process.execPath })
  const at = { task: null, repo: w.repo }
  const found = unwrap(await locateArtifact(ctx, at, "tide", true))
  const words = await blankNotice(ctx, at, found, Date.now() - 1)
  expect(words).toContain("Chrome did not draw the page within")
})
