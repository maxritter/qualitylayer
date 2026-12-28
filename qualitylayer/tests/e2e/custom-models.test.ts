// Models of an agent's own, through the built server: OpenCode's and Pi's lists are read once for a
// lifetime and only when asked, the ids a person adds are kept in the home's config for each harness
// that takes them (and refused for those that do not), and a run that names such an id starts the
// agent with it as one argument, or one environment value. Fixture programs stand in for the agents;
// the home is a temp one.

import { expect, test } from "bun:test"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { RunSummary } from "../../src/core/run/contracts.ts"
import { readLaunch, readRun } from "../../src/core/run/registry.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

const FLASH = "alibaba-token-plan/deepseek-v4.1-flash-1017"
/** The times the fixture was asked for its models; the server's own `--version` check is not one. */
const asked = (path: string): string[] => lines(path).filter((line) => line.startsWith("models"))
const lines = (path: string): string[] => {
  try {
    return readFileSync(path, "utf8").split("\n").filter(Boolean)
  } catch {
    return []
  }
}

test("the server asks OpenCode for its models once for a lifetime, and only when asked", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  try {
    const calls = join(repo.root, "opencode-calls.log")
    const program = fakeExecutable(
      repo.root,
      "opencode-fixture",
      `import {appendFileSync} from "node:fs"\nappendFileSync(${JSON.stringify(calls)}, process.argv.slice(2).join(" ") + "\\n")\nprocess.stdout.write(${JSON.stringify(`${FLASH}\nopencode/big-pickle\n`)})\n`,
    )
    mkdirSync(join(repo.home, ".config", "opencode"), { recursive: true })
    writeFileSync(
      join(repo.home, ".config", "opencode", "opencode.json"),
      `{ "model": "${FLASH}" }`,
    )
    repo.env.QUALITYLAYER_OPENCODE_BIN = program
    const server = await startCockpit(repo)
    repo.onCleanup(() => {
      void server.kill()
    })
    await Bun.sleep(1500)
    expect(asked(calls)).toEqual([])

    const read = async () =>
      (await server.json("/api/subagents")) as {
        agents: { agent: string; models: { id: string }[]; recommended: string }[]
      }
    const answers = await Promise.all([read(), read(), read()])
    const opencode = answers[0]?.agents.find((entry) => entry.agent === "opencode")
    expect(opencode?.models.map((model) => model.id)).toEqual([
      "openai/gpt-6.2-sol",
      "openai/gpt-6.3-astra",
      "openai/gpt-6.1-sol",
      "openai/gpt-6-astra",
      "openai/gpt-6.1-terra",
      "openai/gpt-6-luna",
      FLASH,
      "opencode/big-pickle",
    ])
    expect(opencode?.recommended).toBe(FLASH)
    await read()
    expect(asked(calls)).toEqual(["models --standalone"])

    // The page's settings follow the list: OpenAI is not connected, so no default is an OpenAI model.
    const config = (await server.json("/api/config")) as {
      config: { models: { opencode: { helpers: string; judge: string; design: string } } }
    }
    // Helpers, the judge and the design review (c4f62b62d) each follow the list.
    expect(config.config.models.opencode).toEqual({ helpers: FLASH, judge: FLASH, design: FLASH })
    expect(asked(calls)).toEqual(["models --standalone"])
  } finally {
    repo.cleanup()
  }
})

const ADDED = {
  "claude-code": "my-gateway/claude-opus-5-5",
  codex: "my-proxy-model-1",
  pi: "local-ollama/llama-4:70b",
  opencode: "alibaba-token-plan/deepseek-v4.1-flash-1017",
  grok: "my-grok-model",
} as const

/** An agent program that answers `--version` as the real one does and then waits like a full-screen agent. */
const VERSIONS: Record<string, [string, string]> = {
  "claude-code": ["claude", "2.1.306 (Claude Code)"],
  codex: ["codex", "codex-cli 0.163.0"],
  pi: ["pi", "1.3.0"],
  opencode: ["opencode", "opencode 2.1.1"],
  grok: ["grok", "grok 1.0.62 (1474f9cbdd91) [stable]"],
}
const VARIABLES: Record<string, string> = {
  "claude-code": "QUALITYLAYER_CLAUDE_BIN",
  codex: "QUALITYLAYER_CODEX_BIN",
  pi: "QUALITYLAYER_PI_BIN",
  opencode: "QUALITYLAYER_OPENCODE_BIN",
  grok: "QUALITYLAYER_GROK_BIN",
}
const FLAG: Record<string, string> = {
  "claude-code": "--model",
  codex: "-m",
  pi: "--model",
  grok: "--model",
}

test("a run that names an added id starts each harness with it as one argument (OpenCode: one environment value)", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  const home = repo.env.QUALITYLAYER_HOME as string
  const project = join(home, "projects", "synthetic-project")
  mkdirSync(project, { recursive: true })
  writeFileSync(
    join(project, "project.json"),
    JSON.stringify({ paths: [repo.repo], name: "Synthetic" }),
  )
  repo.env.SHELL = "/bin/sh"
  for (const [agent, [name, version]] of Object.entries(VERSIONS)) {
    const folder = join(repo.root, `bin-${agent}`)
    mkdirSync(folder, { recursive: true })
    const program = fakeExecutable(
      folder,
      name,
      `if (process.argv[2] === "--version") { console.log(${JSON.stringify(version)}); process.exit(0) }\nBun.sleepSync(1000)\n`,
    )
    repo.env[VARIABLES[agent] as string] = program
  }
  const server = await startCockpit(repo)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  const started: string[] = []
  try {
    // A run is refused for an id that is not safe, before anything starts.
    const refused = await server.api("/api/agent-runs", {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify({
        agent: "pi",
        purpose: { kind: "new-task", request: "Synthetic start" },
        cwd: repo.repo,
        idempotencyKey: "custom-refused",
        works: "checkout",
        settings: { model: "x; touch /tmp/oops" },
      }),
    })
    expect(await refused.clone().text()).toBe('{"error":"Invalid model"}')
    expect(refused.status).toBe(409)
    for (const [agent, id] of Object.entries(ADDED)) {
      const response = await server.api("/api/agent-runs", {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({
          agent,
          purpose: { kind: "new-task", request: "Synthetic start" },
          cwd: repo.repo,
          idempotencyKey: `custom-${agent}`,
          works: "checkout",
          settings: { model: id },
        }),
      })
      expect(response.status, agent).toBe(200)
      const made = (await response.json()) as RunSummary
      started.push(made.id)
      const launch = readLaunch(home, made.id)
      expect(launch.argv[0], agent).toBe(repo.env[VARIABLES[agent] as string] as string)
      if (agent === "opencode") {
        expect(launch.env.QUALITYLAYER_OPENCODE_MODEL).toBe(id)
        expect(launch.argv.some((arg) => arg.includes(id))).toBe(false)
      } else {
        const at = launch.argv.indexOf(FLAG[agent] as string)
        expect(at, agent).toBeGreaterThanOrEqual(0)
        expect(launch.argv[at + 1]).toBe(id)
        expect(launch.argv.filter((arg) => arg.includes(id))).toEqual([id])
      }
    }
  } finally {
    for (const id of started) {
      const run = readRun(home, id)
      if (run && run.status !== "stopped")
        await server.api(`/api/agent-runs/${id}/control`, {
          method: "POST",
          headers: { cookie },
          body: JSON.stringify({ action: "stop", generation: run.generation }),
        })
    }
    await server.stop()
    repo.cleanup()
  }
})
