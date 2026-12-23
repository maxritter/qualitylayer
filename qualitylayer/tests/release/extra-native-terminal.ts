import type { ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"
import { lstat, mkdir, opendir, realpath } from "node:fs/promises"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import { antigravityBrainDirectory } from "../../src/core/agents/storage.ts"
import { createNativeSession } from "../../src/core/run/create-session.ts"
import { AGENT_CAPABILITIES, launchSpec } from "../../src/core/run/launch-spec.ts"
import { userMessages } from "../../src/core/task/session-proof.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { type ExtraAppAgent, extraAppMode } from "./extra-native-profile.ts"
import { QUALIFICATION_EFFORT } from "./native-profile.ts"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_SESSIONS = 64
const MAX_CONFIG_BYTES = 1024 * 1024

export function waitNativeExit(
  child: ChildProcess,
  failed: (cause: Error) => void,
): Promise<number> {
  return new Promise((resolve) => {
    child.once("exit", (code) => resolve(code ?? 1))
    child.once("error", (cause) => {
      failed(cause)
      resolve(127)
    })
  })
}

export type ExtraTerminalInput = {
  agent: ExtraAppAgent
  executable: string
  cwd: string
  ownedRoot: string
  env: Record<string, string>
  prompt: string
  resume: string | null
  permission: string
  model?: string
}
export type ExtraTerminalTurn = {
  session: string | null
  resume: boolean
  beforeMessages: number
  beforeSessions: string[]
  argv: string[]
  env: Record<string, string>
}
type Dependencies = {
  create?: typeof createNativeSession
  messages?: typeof userMessages
  uuid?: () => string
}

function beneath(root: string, path: string): boolean {
  const part = relative(root, path)
  return part !== "" && part !== ".." && !part.startsWith(`..${sep}`) && !isAbsolute(part)
}

async function context(input: ExtraTerminalInput) {
  if (
    ![input.executable, input.cwd, input.ownedRoot, input.env.HOME].every((p) => p && isAbsolute(p))
  )
    throw new Error("Outside qualification requires explicit owned paths and native executable")
  const root = await realpath(input.ownedRoot)
  const home = await realpath(input.env.HOME as string)
  if (!beneath(root, home) || !beneath(root, await realpath(input.cwd)))
    throw new Error("Outside qualification HOME and checkout must belong to its disposable run")
  return realCtx({ cwd: input.cwd, env: input.env })
}

async function ownedCopilotDirectory(input: ExtraTerminalInput): Promise<string> {
  const home = await realpath(input.env.HOME as string)
  const requested = input.env.COPILOT_HOME ?? join(home, ".copilot")
  if (!isAbsolute(requested) || !beneath(home, resolve(requested)))
    throw new Error("Copilot config must remain inside its owned HOME")
  let folder = home
  for (const part of relative(home, resolve(requested)).split(sep)) {
    folder = join(folder, part)
    await mkdir(folder, { mode: 0o700 }).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code !== "EEXIST") throw cause
    })
    const entry = await lstat(folder)
    if (entry.isSymbolicLink() || !entry.isDirectory() || !beneath(home, await realpath(folder)))
      throw new Error("Copilot config directory must stay inside its owned HOME without links")
  }
  return folder
}

/** Folder trust loads this fixture's configuration; it grants no tool, path or URL approvals. */
async function trustCopilotFixture(ctx: Ctx, input: ExtraTerminalInput): Promise<void> {
  const repo = await realpath(input.cwd)
  if (!(await lstat(repo)).isDirectory()) throw new Error("Copilot fixture must be a directory")
  const folder = await ownedCopilotDirectory(input)
  const file = join(folder, "config.json")
  const entry = await lstat(file).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code !== "ENOENT") throw cause
    return null
  })
  if (entry && (entry.isSymbolicLink() || !entry.isFile() || entry.size > MAX_CONFIG_BYTES))
    throw new Error("Owned Copilot config must be a bounded regular file without links")
  let held: Record<string, unknown> = {}
  if (entry) {
    const bytes = await ctx.fs.readRegularFile?.(file, MAX_CONFIG_BYTES)
    if (!bytes) throw new Error("Owned Copilot config requires a safe regular-file reader")
    try {
      const parsed = Bun.JSONC.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error()
      const fields = parsed as Record<string, unknown>
      if (
        fields.trustedFolders !== undefined &&
        (!Array.isArray(fields.trustedFolders) ||
          fields.trustedFolders.some((folder: unknown) => typeof folder !== "string"))
      )
        throw new Error()
      held = fields
    } catch {
      throw new Error("Malformed owned Copilot config; no configuration was changed")
    }
  }
  if (
    Array.isArray(held.trustedFolders) &&
    held.trustedFolders.length === 1 &&
    held.trustedFolders[0] === repo
  )
    return
  await ctx.fs.atomicWrite(file, `${JSON.stringify({ ...held, trustedFolders: [repo] })}\n`, {
    mode: 0o600,
  })
}

async function brainSessions(input: ExtraTerminalInput): Promise<string[]> {
  const ctx = await context(input)
  const path = antigravityBrainDirectory(ctx)
  if (!path) throw new Error("The owned Antigravity record directory is unavailable")
  try {
    if (
      !(await lstat(path)).isDirectory() ||
      !beneath(await realpath(input.env.HOME as string), await realpath(path))
    )
      throw new Error("Native records must remain in the owned profile")
    const sessions: string[] = []
    let entries = 0
    for await (const entry of await opendir(path)) {
      if (++entries > MAX_SESSIONS)
        throw new Error("Outside native record discovery exceeded its bound")
      if (entry.isDirectory() && UUID.test(entry.name)) sessions.push(entry.name)
    }
    return sessions
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return []
    throw cause
  }
}

/** Native prompt-mode commands; no managed run, browser action or answer API is involved. */
export function extraTerminalCommand(
  input: ExtraTerminalInput,
  identity: Pick<ExtraTerminalTurn, "session" | "resume">,
): Pick<ExtraTerminalTurn, "argv" | "env"> {
  if (!input.prompt.trim() || input.prompt.includes("\0"))
    throw new Error("A native turn needs a prompt")
  if (identity.session !== null && !UUID.test(identity.session))
    throw new Error("Invalid native conversation identity")
  const mode = extraAppMode(input.agent, input.permission)
  const spec = launchSpec({
    agent: input.agent,
    purpose: { kind: "terminal" },
    permMode: mode,
    ...(identity.session ? { session: identity.session } : {}),
    resume: identity.resume,
    ...(input.model ? { model: input.model } : {}),
    ...(AGENT_CAPABILITIES[input.agent].effort === "separate"
      ? { effort: QUALIFICATION_EFFORT }
      : {}),
  })
  const args = [...spec.args]
  if (!identity.resume && identity.session) {
    const flag = AGENT_CAPABILITIES[input.agent].startSession?.flag
    if (!flag) throw new Error("This native client must create its own conversation first")
    args.push(flag, identity.session)
  }
  if (input.agent === "cursor")
    args.push("--trust", "--print", "--output-format", "stream-json", "--", input.prompt)
  else if (input.agent === "grok")
    args.push("--output-format", "streaming-json", `--single=${input.prompt}`)
  else if (input.agent === "antigravity")
    args.push("--no-server", "--output-format", "stream-json", `--print=${input.prompt}`)
  else {
    if (mode === "allow-tools") {
      args.push("--assisted-approval")
      delete spec.env.COPILOT_ASSISTED_APPROVAL
    }
    args.push("--output-format", "json", `--prompt=${input.prompt}`)
  }
  const env = { ...spec.env }
  const sessionEnv = AGENT_CAPABILITIES[input.agent].sessionEnv
  // Name the same native conversation passed in argv; this creates no managed run or answer.
  if (identity.session && sessionEnv) {
    env[sessionEnv] = identity.session
    env.QUALITYLAYER_AGENT = input.agent
  }
  return { argv: [input.executable, ...args], env }
}

export function admitExtraTerminal(
  agent: ExtraAppAgent,
  keep: boolean,
  permission: string,
): string {
  if (!keep)
    throw new Error("Outside extra-agent qualification requires --keep for native evidence")
  return extraAppMode(agent, permission)
}

export async function prepareExtraTerminalTurn(
  input: ExtraTerminalInput,
  dependencies: Dependencies = {},
): Promise<ExtraTerminalTurn> {
  const ctx = await context(input)
  let session = input.resume
  let resume = session !== null
  if (session !== null && !UUID.test(session))
    throw new Error("Invalid native conversation identity")
  if (session === null && input.agent === "cursor") {
    session = await (dependencies.create ?? createNativeSession)({
      program: input.executable,
      create: ["create-chat"],
      cwd: input.cwd,
      env: input.env,
    })
    resume = true
  } else if (session === null && input.agent !== "antigravity")
    session = (dependencies.uuid ?? randomUUID)()
  const before = session
    ? await (dependencies.messages ?? userMessages)(ctx, {
        agent: input.agent,
        session,
        cwd: input.cwd,
      })
    : null
  if (input.resume && before === null)
    throw new Error("Native continuation has no readable user-message record")
  const command = extraTerminalCommand(input, { session, resume })
  if (input.agent === "copilot") await trustCopilotFixture(ctx, input)
  return {
    session,
    resume,
    beforeMessages: before?.length ?? 0,
    beforeSessions: input.agent === "antigravity" && !session ? await brainSessions(input) : [],
    ...command,
  }
}

/** A requested id alone is no proof: the native record must contain this turn's new human input. */
export async function proveExtraTerminalTurn(
  input: ExtraTerminalInput,
  turn: ExtraTerminalTurn,
  dependencies: Pick<Dependencies, "messages"> = {},
): Promise<string> {
  const ctx = await context(input)
  const sessions = turn.session
    ? [turn.session]
    : (await brainSessions(input)).filter((id) => !turn.beforeSessions.includes(id))
  const matched: string[] = []
  for (const session of sessions) {
    const rows = await (dependencies.messages ?? userMessages)(ctx, {
      agent: input.agent,
      session,
      cwd: input.cwd,
    })
    if (rows && rows.length > turn.beforeMessages && rows.at(-1)?.prompt === input.prompt)
      matched.push(session)
  }
  if (matched.length !== 1)
    throw new Error(
      "Native turn supplied no unique fresh user-message identity; inspect its private records",
    )
  return matched[0] as string
}
