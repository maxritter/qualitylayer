// The setup page's API, in process: what first start shows and does without a terminal. It needs
// the key. Agents are found without a shell's PATH: the machine's PATH here is /usr/bin:/bin, as under Finder.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import { realCtx } from "../../src/ctx.ts"
import { createHandler, type HandlerOptions } from "../../src/server/serve.ts"
import { runSetup, type SetupEvent, setupState } from "../../src/server/setup.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41998
const BASE = `http://127.0.0.1:${PORT}`
const windows = process.platform === "win32"

let repo: TmpRepo
let app = ""
let shell = ""
let handle: (request: Request) => Promise<Response>

/** A login shell that finds nothing, so only the known places can answer. */
const SHELL_FINDS_NOTHING = "#!/bin/sh\nexit 1\n"

function request(path: string, init: RequestInit = {}, token: string | null = TOKEN) {
  const headers: Record<string, string> = {
    host: `127.0.0.1:${PORT}`,
    origin: BASE,
    "content-type": "application/json",
  }
  if (token !== null) headers["x-qualitylayer-token"] = token
  return new Request(`${BASE}${path}`, { ...init, headers })
}

type Found = { agent: string; path: string | null; version: string | null }
/** The parts of the API's replies these tests read. */
type Reply = {
  codexHooks?: "ready" | "pending" | "unchanged"
  setup: {
    agents: Found[]
    app: { folder: string | null; installed: boolean }
  }
  error: { code: string; message: string }
}

const agentOf = (reply: Reply, name: string) =>
  reply.setup.agents.find((a) => a.agent === name) as Found

async function data(path: string, init: RequestInit = {}) {
  const response = await handle(request(path, init))
  return { status: response.status, body: (await response.json()) as Reply }
}

const post = (path: string, body: unknown = {}) =>
  data(path, { method: "POST", body: JSON.stringify(body) })

/** A fake App folder: the install only copies the launcher and records the CLI's path. */
function fakeApp(): string {
  const folder = join(repo.root, "App")
  mkdirSync(folder, { recursive: true })
  for (const name of ["qualitylayer-cli", "qualitylayer-launcher"]) {
    writeFileSync(join(folder, name), "#!/bin/sh\nexit 0\n")
    chmodSync(join(folder, name), 0o755)
  }
  return folder
}

function claudeAt(dir: string): string {
  mkdirSync(dir, { recursive: true })
  return fakeExecutable(dir, "claude", 'console.log("2.1.288 (Claude Code)")\n')
}

function handler(options: HandlerOptions) {
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  return createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub(), options)
}

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  shell = join(repo.root, "login-shell")
  writeFileSync(shell, SHELL_FINDS_NOTHING)
  chmodSync(shell, 0o755)
  app = fakeApp()
  Object.assign(repo.env, {
    PATH: "/usr/bin:/bin",
    SHELL: shell,
    // The system folders (/Applications, /usr/local/bin, Homebrew) the search also reads: an empty
    // root, so a Codex or Claude installed on the machine running the test is never found.
    QUALITYLAYER_SYSTEM_ROOT: join(repo.root, "system"),
  })
  handle = handler({ appFolder: app })
}, 120_000)

afterAll(() => {
  repo?.cleanup()
})

describe("GET /api/setup", () => {
  test("needs the key", async () => {
    expect((await handle(request("/api/setup", {}, null))).status).toBe(401)
    expect((await handle(request("/api/setup/events", {}, null))).status).toBe(401)
    expect((await handle(request("/api/setup", { method: "POST", body: "{}" }, null))).status).toBe(
      401,
    )
  })

  test("a part that throws (as on a customer's Windows) leaves the page standing", async () => {
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const broken = createHandler(
      admitted({
        ...ctx,
        fs: {
          ...ctx.fs,
          exists: async (path: string) => {
            if (path.endsWith("app.json")) throw new Error("EPERM: operation not permitted")
            return ctx.fs.exists(path)
          },
        },
      }),
      { port: PORT, token: TOKEN },
      new Hub(),
      { appFolder: app },
    )
    const response = await broken(request("/api/setup"))
    expect(response.status).toBe(200)
    const body = (await response.json()) as Reply
    expect(body.setup.app.installed).toBe(false)
    expect(readFileSync(join(repo.home, ".qualitylayer", "crash.log"), "utf8")).toContain("setup")
  })

  test("an agent search that throws is answered as not read, so it never blocks opening the App", async () => {
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const broken = createHandler(
      admitted({
        ...ctx,
        env: {
          ...ctx.env,
          get: (name: string) => {
            if (name === "PATH") throw new Error("EINVAL: the PATH could not be read")
            return ctx.env.get(name)
          },
        },
      }),
      { port: PORT, token: TOKEN },
      new Hub(),
      { appFolder: app },
    )
    const response = await broken(request("/api/setup"))
    expect(response.status).toBe(200)
    const body = (await response.json()) as Reply & { setup: { agentsUnread?: boolean } }
    expect(body.setup.agentsUnread).toBe(true)
  })

  test("lists a claude only the known places can reveal", async () => {
    const claude = claudeAt(join(repo.home, ".local", "bin"))
    const answer = await handle(request("/api/setup"))
    expect(answer.status).toBe(200)
    const reply = (await answer.json()) as Reply
    const setup = reply.setup
    const found = agentOf(reply, "claude-code")
    expect(realpathSync(found.path as string)).toBe(realpathSync(claude))
    expect(found.version).toBe("2.1.288")
    expect(agentOf(reply, "codex").path).toBeNull()
    // Setup no longer lists what an install changes, so it does not read the agents' settings.
    expect(setup).not.toHaveProperty("settings")
    expect(setup.app).toEqual({ folder: app, installed: false })
  })

  test.skipIf(windows)(
    "asks the login shell first, where a Finder-started App's PATH is bare",
    async () => {
      const elsewhere = join(repo.root, "elsewhere")
      mkdirSync(elsewhere, { recursive: true })
      const codex = fakeExecutable(elsewhere, "codex", 'console.log("codex-cli 0.98.0")\n')
      const asking = join(repo.root, "shell-with-codex")
      writeFileSync(asking, `#!/bin/sh\ncase "$2" in *codex*) echo ${codex};; *) exit 1;; esac\n`)
      chmodSync(asking, 0o755)
      repo.env.SHELL = asking
      try {
        const { body } = await data("/api/setup")
        const found = agentOf(body, "codex")
        expect(found.path).toBe(codex)
        expect(found.version).toBe("0.98.0")
      } finally {
        repo.env.SHELL = shell
      }
    },
  )
})

describe("POST /api/setup", () => {
  test("installs the App's command line, skills, hook and mod, and reports each step", async () => {
    mkdirSync(join(repo.home, ".claude"), { recursive: true })
    writeFileSync(join(repo.home, ".claude", "settings.json"), "{}\n")
    claudeAt(join(repo.home, ".local", "bin"))

    const events = await handle(request("/api/setup/events"))
    const reader = (events.body as ReadableStream<Uint8Array>).getReader()
    const seen: Record<string, unknown>[] = []
    const reading = (async () => {
      let text = ""
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        text += new TextDecoder().decode(value)
        for (const line of text.split("\n\n").slice(0, -1)) {
          const parsed = JSON.parse(line.replace(/^data: /, "")) as Record<string, unknown>
          seen.push(parsed)
        }
        text = text.slice(text.lastIndexOf("\n\n") + 2)
        if (seen.some((e) => e.type === "done" || e.type === "failed")) return
      }
    })()

    const done = await post("/api/setup")
    await reading
    await reader.cancel()
    expect(done.status).toBe(200)
    expect(Object.keys(done.body).sort()).toEqual(["codexHooks", "ok"])
    expect(done.body).toMatchObject({ codexHooks: "unchanged" })
    const steps = seen.filter((e) => e.type === "step").map((e) => e.step)
    expect(steps).toEqual(expect.arrayContaining(["Placing the binary", "Adding the skills"]))
    expect(steps.at(-1)).toBe("Setting up your agents")
    expect(seen.at(-1)?.type).toBe("done")

    const ql = join(repo.home, ".qualitylayer")
    const manifest = JSON.parse(readFileSync(join(ql, "manifest.json"), "utf8"))
    expect(manifest.kind).toBe("app")
    expect(existsSync(join(ql, "bin", "qualitylayer"))).toBe(true)
    for (const name of ["ql-workflow", "ql-artifact", "ql-manage"])
      expect(existsSync(join(repo.home, ".claude", "skills", name, "SKILL.md"))).toBe(true)
    expect(existsSync(join(repo.home, ".claude", "skills", "ql"))).toBe(false)
    const settings = readFileSync(join(repo.home, ".claude", "settings.json"), "utf8")
    expect(settings).toContain(join(ql, "bin", "qualitylayer"))
    expect(existsSync(join(ql, "mod", "qualitylayer"))).toBe(true)
    const after = await data("/api/setup")
    expect(after.body.setup.app.installed).toBe(true)

    // The pointer the launcher reads went missing (a cleaned-up home): the manifest still says App,
    // but Setup offers its install step again, which writes the pointer back.
    rmSync(join(ql, "app.json"))
    const lost = await data("/api/setup")
    expect(lost.body.setup.app.installed).toBe(false)
  })

  test("refuses to run from a command line that is not an App's", async () => {
    const outside = handler({ appFolder: null })
    const answer = await outside(request("/api/setup", { method: "POST", body: "{}" }))
    expect(answer.status).toBe(400)
    expect(((await answer.json()) as Reply).error.code).toBe("bad_args")
  })
})

describe("a server with no App folder (a machine installed with the command line alone)", () => {
  let solo: TmpRepo

  beforeAll(async () => {
    solo = await tmpRepo()
    Object.assign(solo.env, {
      PATH: "/usr/bin:/bin",
      SHELL: shell,
      QUALITYLAYER_SYSTEM_ROOT: join(solo.root, "system"),
    })
  }, 60_000)
  afterAll(() => solo?.cleanup())

  const soloCtx = () => realCtx({ env: solo.env, cwd: solo.repo })

  test("Setup says its command line can finish it, unless the server runs from source", async () => {
    const compiled = await setupState(soloCtx(), null, BINARY)
    expect(compiled.app).toEqual({ folder: null, installed: false, cliOnly: true })
    const fromSource = await setupState(soloCtx(), null, null)
    expect(fromSource.app).toEqual({ folder: null, installed: false })
  })

  test("a QualityLayer folder outside the home folder is caught when Setup opens, in plain words", async () => {
    const outside = join(solo.root, "elsewhere", ".qualitylayer")
    mkdirSync(outside, { recursive: true })
    const ctx = realCtx({ env: { ...solo.env, QUALITYLAYER_HOME: outside }, cwd: solo.repo })
    const opened = await setupState(ctx, null, BINARY)
    expect(opened.blocked?.title).toBe("QualityLayer can’t be installed in this folder")
    expect(opened.blocked?.move).toContain(`\`QUALITYLAYER_HOME\` points to \`${outside}\``)
    expect(opened.blocked?.detail).toContain("outside HOME")
    // Inside the home folder nothing is in the way; Pilot Shell is noted only when its folder is there.
    const inside = await setupState(soloCtx(), null, BINARY)
    expect(inside).not.toHaveProperty("blocked")
    expect(inside).not.toHaveProperty("pilotShell")
    mkdirSync(join(solo.home, ".pilot"), { recursive: true })
    expect((await setupState(soloCtx(), null, BINARY)).pilotShell).toBe(true)
    rmSync(join(solo.home, ".pilot"), { recursive: true })
  })

  test("finishing Setup installs the command line, skills and hooks without an App", async () => {
    mkdirSync(join(solo.home, ".claude"), { recursive: true })
    writeFileSync(join(solo.home, ".claude", "settings.json"), "{}\n")
    claudeAt(join(solo.home, ".local", "bin"))
    const steps: string[] = []
    const milestones: string[] = []
    const events = new Hub<SetupEvent>()
    events.subscribe((event) => {
      if (event.type !== "step") return
      steps.push(event.step)
      if (milestones.at(-1) !== event.milestone) milestones.push(event.milestone)
    })

    const finished = await runSetup(soloCtx(), null, events, BINARY)
    expect(finished.ok).toBe(true)
    expect(steps).toEqual(expect.arrayContaining(["Placing the binary", "Adding the skills"]))
    // Every real step belongs to one of the three milestones, in their order.
    expect(milestones).toEqual(["checks", "cli", "agents"])

    const ql = join(solo.home, ".qualitylayer")
    expect(JSON.parse(readFileSync(join(ql, "manifest.json"), "utf8")).kind).toBe("standalone")
    expect(existsSync(join(ql, "bin", "qualitylayer"))).toBe(true)
    expect(existsSync(join(ql, "app.json"))).toBe(false)
    expect(existsSync(join(solo.home, ".claude", "skills", "ql-workflow", "SKILL.md"))).toBe(true)
  })
})

describe("Grok Bot", () => {
  test("setup and the App no longer offer the unused Grok routes", async () => {
    expect((await data("/api/setup")).body.setup).not.toHaveProperty("grok")
    expect((await handle(request("/api/setup/grok", { method: "POST", body: "{}" }))).status).toBe(
      404,
    )
    expect(
      (
        await handle(
          request("/api/team/asks/7f3a/grok", {
            method: "POST",
            body: JSON.stringify({ bot: "Researcher" }),
          }),
        )
      ).status,
    ).toBe(404)
  })
})
