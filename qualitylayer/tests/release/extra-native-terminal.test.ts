import { afterEach, expect, test } from "bun:test"
import { spawn } from "node:child_process"
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { sessionIdentity } from "../../src/core/agents/detect.ts"
import type { UserMessageProof } from "../../src/core/task/session-proof.ts"
import { realCtx } from "../../src/ctx.ts"
import {
  admitExtraTerminal,
  type ExtraTerminalInput,
  extraTerminalCommand,
  prepareExtraTerminalTurn,
  proveExtraTerminalTurn,
  waitNativeExit,
} from "./extra-native-terminal.ts"

const SESSION = "10000000-0000-4000-8000-000000000001"
const OTHER = "10000000-0000-4000-8000-000000000002"
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
function fixture(agent: ExtraTerminalInput["agent"]): ExtraTerminalInput {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ql-extra-terminal-")))
  roots.push(root)
  const home = join(root, "home"),
    cwd = join(root, "repo")
  mkdirSync(home)
  mkdirSync(cwd)
  return {
    agent,
    ownedRoot: root,
    executable: process.execPath,
    cwd,
    env: { HOME: home, QUALITYLAYER_HOME: join(root, "ql") },
    prompt: "Use QualityLayer in the terminal",
    resume: null,
    permission: "fewer",
  }
}
const proof = (input: ExtraTerminalInput, session = SESSION): UserMessageProof => ({
  agent: input.agent,
  session,
  cwd: input.cwd,
  prompt: input.prompt,
  recordedAt: Date.now(),
})

test("a missing native executable fails promptly instead of waiting for a nonexistent exit event", async () => {
  const input = fixture("grok")
  let failed = false
  const child = spawn(join(input.ownedRoot, "missing-native"), [], { stdio: "ignore" })
  expect(
    await waitNativeExit(child, () => {
      failed = true
    }),
  ).toBe(127)
  expect(failed).toBe(true)
})
for (const agent of ["cursor", "grok", "antigravity", "copilot"] as const)
  test(`${agent}: native prompt stays one argument and permissions never become implicit bypass`, () => {
    const input = fixture(agent)
    input.prompt = "A1: Approve `literal` $(not-a-shell-command)\nsecond line"
    const result = extraTerminalCommand(input, { session: SESSION, resume: true })
    expect(
      result.argv.filter((arg) =>
        [
          input.prompt,
          `--single=${input.prompt}`,
          `--prompt=${input.prompt}`,
          `--print=${input.prompt}`,
        ].includes(arg),
      ),
    ).toHaveLength(1)
    for (const flag of ["-i", "--allow-all", "--force"]) expect(result.argv).not.toContain(flag)
    expect(result.env).not.toHaveProperty("QUALITYLAYER_RUN")
    if (agent === "antigravity") {
      expect(result.env).not.toHaveProperty("QUALITYLAYER_SESSION")
      expect(result.argv).toContain("--no-server")
    } else
      expect(sessionIdentity(realCtx({ env: { ...input.env, ...result.env } }).env)).toEqual({
        agent,
        id: SESSION,
      })
    expect(result.argv).toContain(
      agent === "antigravity"
        ? "--conversation"
        : agent === "copilot"
          ? "--session-id"
          : "--resume",
    )
    expect(result.argv).toContain(
      agent === "grok" ? "streaming-json" : agent === "copilot" ? "json" : "stream-json",
    )
    if (agent === "grok" || agent === "copilot") expect(result.argv).toContain("high")
    if (agent === "copilot") {
      expect(result.argv).toContain("--assisted-approval")
      expect(result.env.COPILOT_ALLOW_ALL).toBe("false")
      expect(result.env).not.toHaveProperty("COPILOT_ASSISTED_APPROVAL")
    }
  })

test("an undiscovered native conversation gets no invented command identity", () => {
  for (const agent of ["cursor", "grok", "antigravity", "copilot"] as const) {
    const result = extraTerminalCommand(fixture(agent), { session: null, resume: false })
    expect(result.env).not.toHaveProperty("QUALITYLAYER_SESSION")
    expect(result.env).not.toHaveProperty("QUALITYLAYER_AGENT")
    expect(result.env).not.toHaveProperty("QUALITYLAYER_RUN")
  }
})

for (const agent of ["cursor", "grok", "antigravity", "copilot"] as const)
  test(`${agent}: a choice beginning with a dash stays prompt data`, () => {
    const input = fixture(agent)
    input.prompt = "--version"
    const { argv } = extraTerminalCommand(input, { session: SESSION, resume: true })
    if (agent === "grok" || agent === "copilot" || agent === "antigravity") {
      const flag = agent === "grok" ? "--single" : agent === "copilot" ? "--prompt" : "--print"
      expect(argv).toContain(`${flag}=--version`)
    } else expect(argv.slice(-2)).toEqual(["--", "--version"])
  })
test("evidence retention and explicit permission admission remain required", () => {
  expect(() => admitExtraTerminal("grok", false, "fewer")).toThrow("--keep")
  expect(() => admitExtraTerminal("grok", true, "bypass")).toThrow("explicit bypass")
  expect(admitExtraTerminal("copilot", true, "bypass")).toBe("bypass")
})
test("Cursor creates its id first; Grok and Copilot receive an explicit new UUID", async () => {
  const cursor = fixture("cursor")
  let created = false
  const turn = await prepareExtraTerminalTurn(cursor, {
    create: async (options) => {
      expect(options.create).toEqual(["create-chat"])
      expect(options.cwd).toBe(cursor.cwd)
      created = true
      return SESSION
    },
    messages: async () => null,
  })
  expect(created).toBe(true)
  expect(turn.session).toBe(SESSION)
  expect(turn.argv).toContain("--resume")
  for (const agent of ["grok", "copilot"] as const) {
    const planned = await prepareExtraTerminalTurn(fixture(agent), {
      uuid: () => SESSION,
      messages: async () => null,
    })
    expect(planned.session).toBe(SESSION)
    expect(planned.resume).toBe(false)
    expect(planned.argv).toContain(agent === "grok" ? "-s" : "--session-id")
  }
})

test("fresh and resumed Copilot turns keep UUID/model/High/assisted args without conflicting folder flags", async () => {
  const input = fixture("copilot")
  input.model = "kimi-k3"
  for (const resume of [null, SESSION]) {
    input.resume = resume
    const turn = await prepareExtraTerminalTurn(input, {
      uuid: () => SESSION,
      messages: async () => (resume ? [proof(input)] : null),
    })
    expect(turn.session).toBe(SESSION)
    expect(turn.resume).toBe(resume !== null)
    expect(turn.argv.filter((arg) => arg === "--session-id")).toHaveLength(1)
    expect(turn.argv[turn.argv.indexOf("--session-id") + 1]).toBe(SESSION)
    expect(turn.argv).not.toContain("--trust-folder")
    expect(turn.argv).toContain("kimi-k3")
    expect(turn.argv).toContain("high")
    expect(turn.argv).toContain("--assisted-approval")
    expect(turn.argv).toContain("json")
    expect(turn.env.COPILOT_ALLOW_ALL).toBe("false")
    expect(turn.argv).not.toContain("--allow-all")
    expect(turn.argv).not.toContain("--allow-all-tools")
  }
})

test("Copilot trusts only the canonical owned repo and preserves other config fields and source config", async () => {
  const input = fixture("copilot")
  const native = join(input.env.HOME as string, ".copilot")
  const source = join(input.ownedRoot, "source")
  const sibling = join(input.ownedRoot, "sibling-repo")
  mkdirSync(native)
  mkdirSync(source)
  mkdirSync(sibling)
  const sourceFile = join(source, "config.json")
  const sourceBody = '{"trustedFolders":["/personal-project"],"theme":"source-only"}\n'
  writeFileSync(sourceFile, sourceBody)
  const file = join(native, "config.json")
  writeFileSync(
    file,
    '// owned state\n{"theme":"dim","nested":{"kept":true},"trustedFolders":["/old"]}\n',
  )
  input.env.COPILOT_HOME = native
  await prepareExtraTerminalTurn(input, { messages: async () => null })
  const held = JSON.parse(readFileSync(file, "utf8"))
  expect(held).toEqual({
    theme: "dim",
    nested: { kept: true },
    trustedFolders: [realpathSync(input.cwd)],
  })
  expect(held.trustedFolders).not.toContain(sibling)
  expect(held.trustedFolders).not.toContain(input.ownedRoot)
  expect(readFileSync(sourceFile, "utf8")).toBe(sourceBody)
  if (process.platform !== "win32") expect(lstatSync(file).mode & 0o777).toBe(0o600)
})

test("Copilot refuses external config directories before creating or changing their files", async () => {
  const input = fixture("copilot")
  const foreign = fixture("copilot")
  const native = join(foreign.env.HOME as string, ".copilot")
  mkdirSync(native)
  const file = join(native, "config.json")
  const original = '{"theme":"foreign","trustedFolders":[]}\n'
  writeFileSync(file, original)
  input.env.COPILOT_HOME = native
  await expect(prepareExtraTerminalTurn(input)).rejects.toThrow("owned HOME")
  expect(readFileSync(file, "utf8")).toBe(original)
  expect(existsSync(join(input.env.HOME as string, ".copilot"))).toBe(false)
})

test("Copilot refuses linked config directories, ancestors and files without touching external targets", async () => {
  if (process.platform === "win32") return
  for (const kind of ["directory", "ancestor", "file", "dangling-file"]) {
    const input = fixture("copilot")
    const foreign = fixture("copilot")
    const outside = join(foreign.env.HOME as string, "copilot")
    mkdirSync(outside)
    const target = join(outside, "config.json")
    const original = '{"theme":"foreign","trustedFolders":[]}\n'
    if (kind !== "dangling-file") writeFileSync(target, original)
    const home = input.env.HOME as string
    const native = join(home, ".copilot")
    if (kind === "directory") symlinkSync(outside, native)
    else if (kind === "ancestor") symlinkSync(outside, join(home, "profiles"))
    else {
      mkdirSync(native)
      symlinkSync(target, join(native, "config.json"))
    }
    input.env.COPILOT_HOME = kind === "ancestor" ? join(home, "profiles", "copilot") : native
    await expect(prepareExtraTerminalTurn(input)).rejects.toThrow("Copilot config")
    if (kind === "dangling-file") expect(existsSync(target)).toBe(false)
    else expect(readFileSync(target, "utf8")).toBe(original)
    if (kind === "ancestor") expect(existsSync(join(outside, "copilot"))).toBe(false)
    if (kind === "file" || kind === "dangling-file")
      expect(lstatSync(join(native, "config.json")).isSymbolicLink()).toBe(true)
  }
})

test("Copilot refuses malformed or oversized config without clobbering it", async () => {
  for (const original of [
    "{",
    "[]",
    "null",
    '{"trustedFolders":"/foreign"}',
    '{"trustedFolders":[7]}',
    "x".repeat(1024 * 1024 + 1),
  ]) {
    const input = fixture("copilot")
    const native = join(input.env.HOME as string, ".copilot")
    mkdirSync(native)
    const file = join(native, "config.json")
    writeFileSync(file, original)
    await expect(prepareExtraTerminalTurn(input)).rejects.toThrow("Copilot config")
    expect(readFileSync(file, "utf8")).toBe(original)
  }
})

test("Copilot validates the owned checkout before writing folder trust", async () => {
  const input = fixture("copilot")
  const foreign = fixture("copilot")
  input.cwd = foreign.cwd
  await expect(prepareExtraTerminalTurn(input)).rejects.toThrow("disposable run")
  expect(existsSync(join(input.env.HOME as string, ".copilot"))).toBe(false)
})

test("an identical old Cursor input does not prove a new turn at its minute timestamp", async () => {
  const input = fixture("cursor")
  input.resume = SESSION
  input.prompt = "Approve"
  const before = [proof(input)]
  const turn = await prepareExtraTerminalTurn(input, { messages: async () => before })
  await expect(
    proveExtraTerminalTurn(input, turn, { messages: async () => before }),
  ).rejects.toThrow("fresh user-message")
  expect(
    await proveExtraTerminalTurn(input, turn, { messages: async () => [...before, proof(input)] }),
  ).toBe(SESSION)
  await expect(
    proveExtraTerminalTurn(input, turn, { messages: async () => [...before, null] }),
  ).rejects.toThrow("unique")
})
test("missing continuation evidence and paths outside the disposable run fail before launch", async () => {
  const input = fixture("grok")
  input.resume = SESSION
  await expect(prepareExtraTerminalTurn(input, { messages: async () => null })).rejects.toThrow(
    "readable user-message",
  )
  input.cwd = tmpdir()
  await expect(prepareExtraTerminalTurn(input)).rejects.toThrow("disposable run")
})
test("Antigravity requires one new native identity and rejects ambiguity", async () => {
  const input = fixture("antigravity")
  const turn = await prepareExtraTerminalTurn(input)
  expect(turn.session).toBeNull()
  const brain = join(input.env.HOME as string, ".gemini", "antigravity-cli", "brain")
  mkdirSync(join(brain, SESSION), { recursive: true })
  expect(
    await proveExtraTerminalTurn(input, turn, {
      messages: async (_ctx, request) => [proof(input, request.session)],
    }),
  ).toBe(SESSION)
  mkdirSync(join(brain, OTHER))
  await expect(
    proveExtraTerminalTurn(input, turn, {
      messages: async (_ctx, request) => [proof(input, request.session)],
    }),
  ).rejects.toThrow("unique")
})
test("the actual native reader accepts human input and rejects text from a tool", async () => {
  const input = fixture("antigravity")
  const turn = await prepareExtraTerminalTurn(input)
  const logs = join(
    input.env.HOME as string,
    ".gemini",
    "antigravity-cli",
    "brain",
    SESSION,
    ".system_generated",
    "logs",
  )
  mkdirSync(logs, { recursive: true })
  const file = join(logs, "transcript_full.jsonl")
  writeFileSync(file, `${JSON.stringify({ type: "GENERIC", content: input.prompt })}\n`)
  await expect(proveExtraTerminalTurn(input, turn)).rejects.toThrow("unique")
  writeFileSync(
    file,
    `${JSON.stringify({ type: "USER_INPUT", source: "USER_EXPLICIT", created_at: new Date().toISOString(), content: `<USER_REQUEST>\n${input.prompt}\n</USER_REQUEST>` })}\n`,
  )
  expect(await proveExtraTerminalTurn(input, turn)).toBe(SESSION)
})

test("Antigravity resumes its proven conversation and requires a fresh second user record", async () => {
  const input = fixture("antigravity")
  const next = { ...input, resume: SESSION, prompt: "build here" }
  const first = proof(input)
  const resumed = await prepareExtraTerminalTurn(next, { messages: async () => [first] })
  expect(resumed.argv).toContain("--no-server")
  expect(resumed.argv[resumed.argv.indexOf("--conversation") + 1]).toBe(SESSION)
  await expect(
    proveExtraTerminalTurn(next, resumed, { messages: async () => [first] }),
  ).rejects.toThrow("unique")
  expect(
    await proveExtraTerminalTurn(next, resumed, { messages: async () => [first, proof(next)] }),
  ).toBe(SESSION)
})
