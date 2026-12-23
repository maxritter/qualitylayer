// Settings › Agents › Permission prompts: the choice reaches the agents' own settings, or nothing changes.

import { afterAll, expect, test } from "bun:test"
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readConfig, writeConfig } from "../../src/core/config.ts"
import { applyPermissionChoice } from "../../src/core/install/permission-choice.ts"
import { realCtx } from "../../src/ctx.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Sessions, sessionCookieName } from "../../src/server/sessions.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"

const token = "fixture-token"
const base = "http://127.0.0.1:41998"
const roots: string[] = []
afterAll(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "ql-perm-route-"))
  roots.push(root)
  const ctx = realCtx({
    cwd: root,
    env: { HOME: root, QUALITYLAYER_HOME: join(root, ".qualitylayer") },
  })
  await mkdir(ctx.home, { recursive: true })
  await mkdir(join(root, ".claude"))
  const claude = join(root, ".claude", "settings.json")
  await writeFile(claude, '{"theme":"mine"}\n')
  await writeFile(
    join(ctx.home, "manifest.json"),
    JSON.stringify({
      schema: 2,
      version: "16.0.0",
      installed: 1,
      entries: [],
      dirs: [],
      asksPermissions: true,
    }),
  )
  await writeConfig(ctx, { perm: "bypass" })
  expect((await applyPermissionChoice(ctx)).ok).toBe(true)
  const sessions = new Sessions(ctx)
  const handle = createHandler(admitted(ctx), { token, port: 41998, sessions }, new Hub())
  const cookie = `${sessionCookieName(token)}=${await sessions.start(true)}`
  const keep = (patch: Record<string, unknown> = { perm: "own" }) =>
    handle(
      new Request(`${base}/api/config`, {
        method: "PUT",
        headers: { host: "127.0.0.1:41998", origin: base, cookie },
        body: JSON.stringify(patch),
      }),
    )
  return { ctx, claude, keep }
}

test("keeping the prompts takes out what the installer set and leaves the person's own settings", async () => {
  const f = await fixture()
  expect(await readFile(f.claude, "utf8")).toContain("bypassPermissions")
  expect(await (await f.keep()).json()).toMatchObject({ ok: true })
  expect(JSON.parse(await readFile(f.claude, "utf8"))).toEqual({ theme: "mine" })
  expect((await readConfig(f.ctx)).perm).toBe("own")
})

test("choosing Agent settings removes the managed bypass at Save, before a restart", async () => {
  const f = await fixture()
  expect(await readFile(f.claude, "utf8")).toContain("bypassPermissions")
  const reply = await f.keep({ agents: { "claude-code": { permMode: "own" } } })
  expect(await reply.json()).toMatchObject({ ok: true })
  expect(JSON.parse(await readFile(f.claude, "utf8"))).toEqual({ theme: "mine" })
  const config = await readConfig(f.ctx)
  expect(config.perm).toBe("bypass")
  expect(config.agents["claude-code"].permMode).toBe("own")
})

test.skipIf(process.platform === "win32")(
  "settings that cannot be put back keep the old choice and say why",
  async () => {
    const f = await fixture()
    await writeFile(f.claude, "{ broken")
    const reply = (await (await f.keep()).json()) as { ok: boolean }
    const { perm, permChosen } = await readConfig(f.ctx)
    expect({ ok: reply.ok, perm, permChosen }).toEqual({
      ok: false,
      perm: "bypass",
      permChosen: true,
    })
    await chmod(f.claude, 0o600)
  },
)
