import { expect, test as nativeTest } from "bun:test"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { runAgentHost } from "../../src/core/run/host.ts"
import {
  createLaunchOverlays,
  launchHooks,
  launchHooksFolder,
} from "../../src/core/run/launch-hooks.ts"
import {
  createRun,
  nextGeneration,
  readRun,
  updateRun,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

const test = nativeTest

/**
 * An agent that exits with `code` once its release file exists. The host identifies the agent just
 * after starting it, and one that has already exited cannot be identified: the host stops with that
 * error instead of the agent's exit, which is what a busy runner showed for an agent that exits at once.
 */
const holding = (code: number) =>
  `const { existsSync } = require("node:fs")
setInterval(() => { if (existsSync(process.env.AGENT_RELEASE)) process.exit(${code}) }, 10)`

/** Releases the run's agent once its host has recorded it (and stops looking when the fixture is gone). */
function releaseWhenRecorded(home: string, id: string, root: string, release: string) {
  void (async () => {
    while (existsSync(root) && !readRun(home, id)?.lead) await Bun.sleep(10)
    try {
      writeFileSync(release, "")
    } catch {
      // The fixture is gone: its test has ended.
    }
  })()
}

/** A run whose launch carries an OpenCode overlay config directory over a stand-in for the person's own. */
async function launched(name: string, program: (agent: string) => string[]) {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const agent = fakeExecutable(fixture.root, name, holding(0))
  const release = join(fixture.root, `${name}.release`)
  const run = createRun(home, {
    agent: "opencode",
    cwd: fixture.repo,
    purpose: { kind: "task", task: "demo~task" },
    idempotencyKey: name,
  })
  releaseWhenRecorded(home, run.id, fixture.root, release)
  const own = join(fixture.root, "opencode-own")
  mkdirSync(own)
  writeFileSync(join(own, "opencode.json"), '{"theme":"kept"}')
  const overlay = (generation: number, extra: Record<string, string> = {}) => {
    const folder = launchHooksFolder(home, run.id, generation)
    const hooks = launchHooks({
      agent: "opencode",
      binary: "/opt/ql/qualitylayer",
      folder,
      version: "2.2.5",
    })
    createLaunchOverlays(folder, hooks.overlays, { OPENCODE_CONFIG_DIR: own, ...extra })
    return { folder, hooks }
  }
  const { folder, hooks } = overlay(run.generation)
  expect(existsSync(join(folder, "opencode", "plugins", "qualitylayer", "index.ts"))).toBe(true)
  writeLaunch(home, run.id, {
    argv: program(agent),
    cwd: fixture.repo,
    env: { ...fixture.env, ...hooks.env, AGENT_RELEASE: release },
    cols: 100,
    rows: 24,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  return { fixture, home, run, folder, own, overlay, release }
}

test("the overlay folder is gone once the agent has exited, and the person's folder is whole", async () => {
  const { fixture, home, run, folder, own } = await launched("exits-clean", (agent) => [agent])
  try {
    await runAgentHost(home, run.id)
    expect(readRun(home, run.id)?.status).toBe("stopped")
    expect(existsSync(folder)).toBe(false)
    expect(readFileSync(join(own, "opencode.json"), "utf8")).toBe('{"theme":"kept"}')
  } finally {
    fixture.cleanup()
  }
})

test("it is gone after a non-zero exit as well", async () => {
  const { fixture, home, run, folder } = await launched("exits-failing", () => [
    process.execPath,
    "-e",
    holding(3),
  ])
  try {
    await runAgentHost(home, run.id)
    expect(readRun(home, run.id)?.status).toBe("stopped")
    expect(existsSync(folder)).toBe(false)
  } finally {
    fixture.cleanup()
  }
})

test("it is gone when the host itself fails to start the agent", async () => {
  const { fixture, home, run, folder } = await launched("never-starts", () => [
    "/nonexistent/agent-binary",
  ])
  try {
    await runAgentHost(home, run.id).catch(() => {})
    expect(existsSync(folder)).toBe(false)
  } finally {
    fixture.cleanup()
  }
})

test("a restart's next launch keeps its overlay when the previous agent's host exits", async () => {
  const { fixture, home, run, folder, overlay } = await launched("restart-order", (agent) => [
    agent,
  ])
  try {
    // The restart prepares the next generation's launch while the previous agent is still alive.
    const next = overlay(run.generation + 1)
    expect(next.folder).not.toBe(folder)
    await runAgentHost(home, run.id)
    expect(existsSync(folder)).toBe(false)
    expect(existsSync(join(next.folder, "opencode", "plugins", "qualitylayer", "index.ts"))).toBe(
      true,
    )
  } finally {
    fixture.cleanup()
  }
})

test("a host that starts removes the earlier generations a killed host left, bringing back what their agents made", async () => {
  const { fixture, home, run, own, overlay, release } = await launched(
    "stale-generations",
    (agent) => [agent],
  )
  try {
    // Generation 1 was launched and its host killed: its folder stays, with a file its agent made.
    const old = launchHooksFolder(home, run.id, 1)
    writeFileSync(join(old, "opencode", "added.txt"), "made by the old agent")
    updateRun(home, run.id, run.generation, { status: "stopped" })
    const second = nextGeneration(home, run.id, run.generation, {})
    expect(second.generation).toBe(2)
    const mine = overlay(2)
    // A launch being prepared for a later generation is not this host's to remove.
    const later = overlay(3)
    writeLaunch(home, run.id, {
      argv: [process.execPath, "-e", holding(0)],
      cwd: fixture.repo,
      env: { ...fixture.env, ...mine.hooks.env, AGENT_RELEASE: release },
      cols: 100,
      rows: 24,
      colors: { fg: 0, bg: 0xffffff, cursor: 0 },
    })
    await runAgentHost(home, run.id)
    expect(existsSync(old)).toBe(false)
    expect(readFileSync(join(own, "added.txt"), "utf8")).toBe("made by the old agent")
    expect(existsSync(mine.folder)).toBe(false)
    expect(existsSync(later.folder)).toBe(true)
    expect(existsSync(join(own, "plugins"))).toBe(false)
  } finally {
    fixture.cleanup()
  }
})
