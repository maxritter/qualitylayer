import { expect, test } from "bun:test"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { settledSignIns } from "../../src/core/agents/health.ts"
import type { AgentHealth } from "../../src/core/agents/health-types.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { config, page, world } from "../helpers/lastingWorld.ts"

const TOKEN = "agent-artifact-tools-local-key",
  PORT = 41974,
  BASE = `http://127.0.0.1:${PORT}`
const request = (path: string, body?: unknown, auth = true) =>
  new Request(`${BASE}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      host: `127.0.0.1:${PORT}`,
      origin: BASE,
      ...(auth ? { "x-qualitylayer-token": TOKEN } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

test("agent diagnostics need auth, and probe only on explicit paired checks", async () => {
  const w = await world()
  const hub = new Hub()
  let handle: ReturnType<typeof createHandler> | undefined
  let context: Ctx | undefined
  try {
    const repo = await w.repo("agent-diagnostics"),
      calls = join(w.root, "calls")
    await writeFile(calls, "")
    const binary = (name: string, version: string) =>
      fakeExecutable(
        w.root,
        name,
        `import {appendFileSync} from "node:fs"; if(process.argv.at(-1)!=="--version")process.exit(9);appendFileSync(${JSON.stringify(calls)},${JSON.stringify(`${name}\n`)});console.log(${JSON.stringify(version)});`,
      )
    const ctx = realCtx({
      cwd: repo.dir,
      env: {
        HOME: join(w.root, "home"),
        QUALITYLAYER_HOME: w.home,
        PATH: "/usr/bin:/bin",
        SHELL: "/bin/sh",
        QUALITYLAYER_CLAUDE_BIN: binary("claude", "Claude Code 2.1.302"),
        QUALITYLAYER_CODEX_BIN: binary("codex", "codex-cli 0.163.0"),
        QUALITYLAYER_PI_BIN: binary("pi", "1.3.0"),
        QUALITYLAYER_OMP_BIN: binary("omp", "omp 0.1.0"),
        QUALITYLAYER_OPENCODE_BIN: binary("opencode", "2.0.32"),
        QUALITYLAYER_CURSOR_BIN: binary("cursor-agent", "2026.10.19-6bbf2c4"),
        QUALITYLAYER_GROK_BIN: binary("grok", "grok 1.0.62 (1474f9cbdd91) [stable]"),
        QUALITYLAYER_ANTIGRAVITY_BIN: binary("agy", "1.4.4"),
        QUALITYLAYER_COPILOT_BIN: binary("copilot", "GitHub Copilot CLI 1.0.105"),
      },
    })
    context = ctx
    handle = createHandler(admitted(ctx), { port: PORT, token: TOKEN }, hub)
    expect((await handle(request("/api/agents", undefined, false))).status).toBe(401)
    expect((await handle(request("/api/agents/check", {}, false))).status).toBe(401)
    const before = await handle(request("/api/agents"))
    expect(before.status).toBe(200)
    const cached = (await before.json()) as { agents: AgentHealth[] }
    expect(cached.agents.every((row) => row.status === "not-checked")).toBe(true)
    expect(await readFile(calls, "utf8")).toBe("")
    expect((await handle(request("/api/agents/check", {}))).status).toBe(403)
    const session = await handle(request("/api/session", {}))
    const cookie = session.headers.get("set-cookie")?.split(";")[0]
    if (!cookie) throw new Error("Missing key-paired diagnostic session")
    const checkRequest = request("/api/agents/check", {})
    checkRequest.headers.set("cookie", cookie)
    const checked = await handle(checkRequest)
    expect(checked.status).toBe(200)
    expect(
      ((await checked.json()) as { agents: AgentHealth[] }).agents.every(
        (row) => row.status === "available",
      ),
    ).toBe(true)
    await handle(request("/api/agents"))
    expect((await readFile(calls, "utf8")).trim().split("\n").sort()).toEqual([
      "agy",
      "claude",
      "codex",
      "copilot",
      "cursor-agent",
      "grok",
      "omp",
      "opencode",
      "pi",
    ])
  } finally {
    if (context) await settledSignIns(context)
    hub.close()
    await handle?.close()
    await w.cleanup()
  }
})

test("browser opening keeps the exact selected artifact page and section in an authenticated live viewer", async () => {
  const w = await world()
  const hub = new Hub()
  let handle: ReturnType<typeof createHandler> | undefined
  try {
    const repo = await w.repo("browser-artifact")
    await registerProject(repo.ctx, repo.ref)
    await repo.write({
      ".qualitylayer/artifacts/model/artifact.json": config({ source: "app" }),
      "app/index.html": page("Home"),
      "app/settings.html": page(
        "Settings",
        '<section id="billing" data-screen-label="Billing"><h1>Billing</h1></section>',
      ),
    })
    const opened: string[][] = []
    handle = createHandler(admitted(repo.ctx), { port: PORT, token: TOKEN }, hub, {
      opener: {
        platform: "darwin",
        run: async (argv) => {
          opened.push(argv)
          return 0
        },
      },
    })
    const file = ".qualitylayer/artifacts/model/settings.html",
      path = `/api/projects/${repo.ref.id}/artifacts/${encodeURIComponent(file)}/open`
    expect(
      (await handle(request(path, { how: "browser", viewer: true, section: "Billing" }, false)))
        .status,
    ).toBe(401)
    expect(opened).toHaveLength(0)
    const response = await handle(
      request(path, { how: "browser", viewer: true, section: "Billing" }),
    )
    expect((await response.json()).ok).toBe(true)
    expect(opened).toHaveLength(1)
    const url = new URL(opened[0]?.[1] as string)
    expect(url.origin).toBe(BASE)
    expect(url.hash).toBe(`#/${"artifact"}/${repo.ref.id}/${encodeURIComponent(file)}/Billing`)
    expect(url.pathname).toStartWith("/pair/")
    expect(url.search).toBe("?in=browser")
    const paired = await handle(new Request(url, { headers: { host: `127.0.0.1:${PORT}` } }))
    expect(paired.status).toBe(302)
    expect(paired.headers.get("location")).toBe("/?in=browser")
    expect(paired.headers.get("set-cookie")).toBeTruthy()
    const invalid = await handle(
      request(path, { how: "browser", viewer: true, section: "bad\nsection" }),
    )
    expect((await invalid.json()).ok).toBe(false)
    expect(opened).toHaveLength(1)
  } finally {
    hub.close()
    await handle?.close()
    await w.cleanup()
  }
})
