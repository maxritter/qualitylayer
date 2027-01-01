// The update channel over the config route: only a key-paired session may choose it, and a change
// asks the shell to check again so an update found on the other channel does not stay offered.

import { afterEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readConfig } from "../../src/core/config.ts"
import { requestPath } from "../../src/core/update/state.ts"
import { realCtx } from "../../src/ctx.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Sessions, sessionCookieName } from "../../src/server/sessions.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"

const token = "update-channel-key"
const base = "http://127.0.0.1:41998"
const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function fixture(options: { shell: boolean }) {
  const root = await mkdtemp(join(tmpdir(), "ql-update-channel-"))
  roots.push(root)
  const ctx = realCtx({ cwd: root, env: { HOME: root, QUALITYLAYER_HOME: join(root, "ql") } })
  await mkdir(ctx.home, { recursive: true })
  if (options.shell)
    await writeFile(
      join(ctx.home, "update.json"),
      JSON.stringify({ current: "12.0.0", state: "idle", available: null }),
    )
  const sessions = new Sessions(ctx)
  const handle = createHandler(admitted(ctx), { token, port: 41998, sessions }, new Hub())
  const app = `${sessionCookieName(token)}=${await sessions.start(true)}`
  const browser = `${sessionCookieName(token)}=${await sessions.start(false)}`
  const put = (patch: unknown, cookie: string) =>
    handle(
      new Request(`${base}/api/config`, {
        method: "PUT",
        headers: { host: "127.0.0.1:41998", origin: base, cookie },
        body: JSON.stringify(patch),
      }),
    )
  return { ctx, put, app, browser }
}

describe("PUT /api/config with updates.channel", () => {
  test("a browser the App did not open is refused and the file is left alone", async () => {
    const f = await fixture({ shell: true })
    const refused = await f.put({ updates: { channel: "beta" } }, f.browser)
    expect(refused.status).toBe(403)
    expect((await readConfig(f.ctx)).updates.channel).toBeUndefined()
    expect(existsSync(requestPath(f.ctx, "check"))).toBe(false)
  })

  // The test build is a prerelease, so unset already follows Beta: Stable is the change.
  test("the App stores the choice, and the shell is asked to check again", async () => {
    const f = await fixture({ shell: true })
    const saved = await f.put({ updates: { channel: "stable" } }, f.app)
    expect(saved.status).toBe(200)
    expect((await readConfig(f.ctx)).updates.channel).toBe("stable")
    expect(existsSync(requestPath(f.ctx, "check"))).toBe(true)
  })

  test("a choice that changes nothing, another setting or no shell asks for no check; an unknown channel is refused", async () => {
    const f = await fixture({ shell: true })
    expect((await f.put({ updates: { channel: "beta" } }, f.app)).status).toBe(200)
    expect((await f.put({ editor: "zed" }, f.app)).status).toBe(200)
    expect(existsSync(requestPath(f.ctx, "check"))).toBe(false)
    expect((await f.put({ updates: { channel: "stable" } }, f.app)).status).toBe(200)
    await rm(requestPath(f.ctx, "check"))
    expect((await f.put({ updates: { channel: "stable" } }, f.app)).status).toBe(200)
    expect(existsSync(requestPath(f.ctx, "check"))).toBe(false)
    expect((await f.put({ updates: { channel: "beta" } }, f.app)).status).toBe(200)
    expect(existsSync(requestPath(f.ctx, "check"))).toBe(true)

    {
      const f = await fixture({ shell: false })
      expect((await f.put({ updates: { channel: "stable" } }, f.app)).status).toBe(200)
      expect(existsSync(requestPath(f.ctx, "check"))).toBe(false)
    }

    {
      const f = await fixture({ shell: true })
      expect((await f.put({ updates: { channel: "nightly" } }, f.app)).status).toBe(400)
    }
  })
})
