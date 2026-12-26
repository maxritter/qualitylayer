import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { AGENT_DISPLAY_ORDER, BINARIES, NATIVE_AGENTS } from "../../src/core/agents/ids.ts"
import { SOURCES } from "../../src/core/cost/usage-sources.ts"
import { nativeIntegrationFiles } from "../../src/core/install/native-integrations.ts"
import { detectAgents } from "../../src/core/install/skills.ts"
import { AGENT_CAPABILITIES } from "../../src/core/run/launch-spec.ts"

const root = realpathSync(mkdtempSync(join(tmpdir(), "ql-oh-my-pi-")))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const envOf = (vars: Record<string, string> = {}) => ({
  get: (name: string) => vars[name],
  cwd: () => root,
})

describe("Oh My Pi, the ninth native agent", () => {
  test("it comes right after Pi in both orders and runs the omp binary", () => {
    const at = NATIVE_AGENTS.indexOf("pi")
    expect(NATIVE_AGENTS[at + 1]).toBe("oh-my-pi")
    expect(NATIVE_AGENTS).toHaveLength(9)
    const shown = AGENT_DISPLAY_ORDER.indexOf("pi")
    expect(AGENT_DISPLAY_ORDER[shown + 1]).toBe("oh-my-pi")
    expect(BINARIES["oh-my-pi"]).toBe("omp")
  })

  test("agents.json carries its resume, session, directory and approval arguments", () => {
    const caps = AGENT_CAPABILITIES["oh-my-pi"]
    expect(caps.resumeArg).toBe("--resume")
    expect(caps.startSession).toEqual({ flag: "--session-id", id: "uuid" })
    expect(caps.addDirFlag).toBe("--add-dir")
    expect(caps.configDirEnv).toBe("PI_CODING_AGENT_DIR")
    expect(caps.permissionModes.map((mode) => mode.args)).toEqual([
      ["--approval-mode", "always-ask"],
      ["--approval-mode", "write"],
      ["--approval-mode", "yolo"],
    ])
  })

  test("its skills and extension install under ~/.omp/agent next to Pi's", () => {
    const home = mkdtempSync(join(root, "home-"))
    mkdirSync(join(home, ".pi", "agent"), { recursive: true })
    mkdirSync(join(home, ".omp", "agent"), { recursive: true })
    const targets = detectAgents(envOf(), home)
    const names = targets.map((target) => target.agent)
    expect(names.indexOf("oh-my-pi")).toBe(names.indexOf("pi") + 1)
    const omp = targets.find((target) => target.agent === "oh-my-pi")
    expect(omp?.skills).toBe(join(home, ".omp", "agent", "skills"))
    const files = nativeIntegrationFiles("/bin/qualitylayer", omp as NonNullable<typeof omp>)
    expect(files.map((file) => file.path)).toEqual([
      join(home, ".omp", "agent", "extensions", "qualitylayer", "index.ts"),
    ])
  })

  test("usage is read from its own folder with the Pi transcript parser", () => {
    const source = SOURCES.find((entry) => entry.agent === "oh-my-pi")
    if (!source) throw new Error("Oh My Pi has no usage source")
    expect(SOURCES.findIndex((entry) => entry.agent === "oh-my-pi")).toBe(
      SOURCES.findIndex((entry) => entry.agent === "pi") + 1,
    )
    const rows = [
      { type: "session", id: "omp-1", cwd: "/repo" },
      {
        type: "message_end",
        message: {
          role: "assistant",
          responseId: "r1",
          timestamp: 100,
          model: "gpt-6.2-sol",
          content: [{ type: "text", text: "done" }],
          usage: { input: 10, output: 4, cacheRead: 30, cacheWrite: 2 },
        },
      },
    ]
    const parser = source.parse()
    parser.chunk(rows.map((row) => JSON.stringify(row)).join("\n"))
    const calls = parser.finish()
    expect(calls).toHaveLength(1)
    expect(calls[0]?.tokens).toMatchObject({ input: 10, output: 4, cacheRead: 30 })
  })

  test("native extension imports @oh-my-pi/pi-tui for oh-my-pi and @earendil-works/pi-tui for pi", async () => {
    const { nativeIntegrationFiles } = await import("../../src/core/install/native-integrations.ts")
    const [ompExt] = nativeIntegrationFiles("/bin/ql", {
      agent: "oh-my-pi",
      label: "Oh My Pi",
      skills: "/home/u/.omp/agent/skills",
    })
    const [piExt] = nativeIntegrationFiles("/bin/ql", {
      agent: "pi",
      label: "Pi",
      skills: "/home/u/.pi/agent/skills",
    })
    expect(ompExt?.text).toContain('import("@oh-my-pi/pi-tui/text/width")')
    expect(ompExt?.text).not.toContain("@earendil-works/pi-tui")
    expect(ompExt?.text).toContain('const AGENT = "oh-my-pi"')
    expect(piExt?.text).toContain('import("@earendil-works/pi-tui")')
    expect(piExt?.text).toContain('const AGENT = "pi"')
  })
})
