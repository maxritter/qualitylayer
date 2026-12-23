import { createHash } from "node:crypto"
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { probeAccount } from "../../src/core/agents/account.ts"
import { BINARY_VARIABLES } from "../../src/core/agents/binary.ts"
import { type NativeAgent, validModelId } from "../../src/core/agents/ids.ts"
import { nativeEffort } from "../../src/core/conversation/types.ts"
import { machineIdentity } from "../../src/core/licensing-client/identity.ts"
import { realCtx } from "../../src/ctx.ts"
import { openAntigravityLogin } from "./antigravity-prompt.ts"
import { installCandidateNative } from "./candidate-native-install.ts"

export type ExtraAppAgent = "cursor" | "grok" | "antigravity" | "copilot"
export const extraAppAgent = (agent: NativeAgent): agent is ExtraAppAgent =>
  agent === "cursor" || agent === "grok" || agent === "antigravity" || agent === "copilot"

export function extraAppMode(agent: ExtraAppAgent, permission: string): string {
  if (agent === "copilot" && permission === "bypass") return "bypass"
  if (permission === "own") return "ask"
  if (permission === "fewer")
    return agent === "cursor" ? "auto-review" : agent === "copilot" ? "allow-tools" : "auto"
  throw new Error(
    "Extra-agent QA requires Ask first or native Auto; explicit bypass is supported only for Copilot",
  )
}

export function admitExtraApp(
  agent: ExtraAppAgent,
  newTaskInApp: boolean,
  keep: boolean,
  permission: string,
): string {
  if (!newTaskInApp || !keep)
    throw new Error(
      "Extra agents require --new-task-in-app and --keep; no outside adapter is qualified",
    )
  return extraAppMode(agent, permission)
}

type CursorAuth = { accessToken: string; refreshToken?: string }
type Witness = { path: string; sha256: string | null }
type Snapshot = {
  agent: ExtraAppAgent
  source: Witness[]
  copied?: Witness
  cursor?: { home: string; sha256: string; read: (home: string) => CursorAuth }
  executable: Witness
}
const snapshots = new Map<string, Snapshot>()
const sha = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex")

function bytes(path: string): Buffer {
  const before = lstatSync(path)
  if (!before.isFile() || before.isSymbolicLink() || before.size > 1024 * 1024)
    throw new Error("Extra-agent auth/config requires a bounded regular file")
  const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  let value: Buffer
  try {
    const opened = fstatSync(descriptor)
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino)
      throw new Error("Extra-agent source was replaced before opening")
    value = readFileSync(descriptor)
    const after = fstatSync(descriptor)
    if (after.size !== opened.size || after.mtimeMs !== opened.mtimeMs)
      throw new Error("Extra-agent source changed while open")
  } finally {
    closeSync(descriptor)
  }
  const after = lstatSync(path)
  if (before.dev !== after.dev || before.ino !== after.ino || before.mtimeMs !== after.mtimeMs)
    throw new Error("Extra-agent source changed while it was read")
  return value
}

const witness = (path: string): Witness => ({
  path,
  sha256: existsSync(path) ? sha(bytes(path)) : null,
})
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Extra-agent configuration is not an object")
  return value as Record<string, unknown>
}

export type CursorModelWitness = { requested: string; selectionSha256: string }
const cursorParameter = /^[a-zA-Z0-9._-]{1,64}$/

function matchesCursorModel(
  requested: string,
  id: string,
  parameters: ReadonlyMap<string, string>,
): boolean {
  if (requested === id) return true
  if (requested.startsWith(`${id}[`) && requested.endsWith("]")) {
    const pairs = requested.slice(id.length + 1, -1).split(",")
    const keys = new Set<string>()
    return pairs.every((pair) => {
      const [key, value, extra] = pair.split("=")
      if (!key || !value || extra !== undefined || keys.has(key)) return false
      keys.add(key)
      return parameters.get(key) === value && (key !== "effort" || nativeEffort(value) === value)
    })
  }
  const effort = nativeEffort(parameters.get("effort"))
  const fast = parameters.get("fast")
  return (
    effort !== undefined &&
    (fast === "true" || fast === "false") &&
    requested === `${id}-${effort}${fast === "true" ? "-fast" : ""}`
  )
}

/** Bind a requested Cursor CLI model to a complete native selection without retaining its config. */
export function readCursorQualificationModel(
  state: string,
  configDir: string | undefined,
  requested: string | undefined,
): CursorModelWitness | undefined {
  if (!validModelId("cursor", requested) || requested === "auto") return undefined
  try {
    const owned = join(realpathSync(dirname(state)), "home", ".cursor")
    if (configDir !== owned || realpathSync(owned) !== owned) return undefined
    const config = object(JSON.parse(bytes(join(owned, "cli-config.json")).toString()))
    const model = object(config.selectedModel)
    const id = model.modelId
    if (
      !validModelId("cursor", id) ||
      id.includes("[") ||
      id === "auto" ||
      !Array.isArray(model.parameters) ||
      model.parameters.length > 16
    )
      return undefined
    const parameters = new Map<string, string>()
    for (const parameter of model.parameters as unknown[]) {
      const { id: key, value } = object(parameter)
      if (
        typeof key !== "string" ||
        typeof value !== "string" ||
        !cursorParameter.test(key) ||
        !cursorParameter.test(value) ||
        parameters.has(key)
      )
        return undefined
      parameters.set(key, value)
    }
    if (matchesCursorModel(requested, id, parameters))
      return { requested, selectionSha256: sha(JSON.stringify([id, [...parameters].sort()])) }
  } catch {
    // Missing or unreadable native state leaves the release check without inheritance evidence.
  }
  return undefined
}

/** The same two existing own OAuth services as the preserved Cursor qualification helper. */
function cursorAuth(home: string): CursorAuth {
  if (process.platform !== "darwin") throw new Error("Cursor QA keychain preparation is macOS-only")
  const read = (service: "cursor-access-token" | "cursor-refresh-token") => {
    const result = Bun.spawnSync(
      ["/usr/bin/python3", join(import.meta.dir, "person-keychain.py"), "--cursor", service],
      {
        env: { HOME: home, USERPROFILE: home, PATH: "/usr/bin:/bin" },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout: 10_000,
      },
    )
    if (result.exitCode !== 0)
      throw new Error(
        "Existing Cursor OAuth keychain reader refused; no login or fallback attempted",
      )
    return result.stdout.toString().trim()
  }
  const accessToken = read("cursor-access-token")
  const refreshToken = read("cursor-refresh-token")
  if (!accessToken) throw new Error("Existing Cursor OAuth access token is unavailable")
  return { accessToken, ...(refreshToken ? { refreshToken } : {}) }
}

export type ExtraNativeProfile = {
  openLogin?: () => Disposable
  env: Record<string, string>
  permMode: string
  evidence: {
    agent: ExtraAppAgent
    home: string
    executable: string
    executableSha256: string
    accountState: "signed-in" | "unprobed"
    auth: string
    permission: string
    permMode: string
  }
}

export async function prepareExtraNativeProfile(
  options: {
    agent: ExtraAppAgent
    home: string
    sourceHome: string
    repo: string
    binary: string
    executable: string
    env: Record<string, string>
    permission: string
    agyPrompt?: boolean
    minimumLifetimeMs: number
  },
  dependencies: {
    install?: (...args: Parameters<typeof installCandidateNative>) => Promise<unknown>
    account?: typeof probeAccount
    cursor?: (home: string) => CursorAuth
  } = {},
): Promise<ExtraNativeProfile> {
  const { agent, home, repo, binary } = options
  const permMode = extraAppMode(agent, options.permission)
  if (!Number.isFinite(options.minimumLifetimeMs) || options.minimumLifetimeMs <= 0)
    throw new Error("Extra-agent qualification requires a finite positive auth lifetime")
  if (!isAbsolute(home) || !isAbsolute(options.sourceHome) || !isAbsolute(options.executable))
    throw new Error("Extra-agent QA requires explicit absolute home, source and executable pins")
  const sourceHome = realpathSync(options.sourceHome)
  const owned = realpathSync(home)
  const part = relative(sourceHome, owned)
  const sourcePart = relative(owned, sourceHome)
  if (
    owned === sourceHome ||
    (!part.startsWith(`..${sep}`) && part !== ".." && !isAbsolute(part)) ||
    (!sourcePart.startsWith(`..${sep}`) && sourcePart !== ".." && !isAbsolute(sourcePart)) ||
    snapshots.has(owned)
  )
    throw new Error("Extra-agent QA requires a fresh owned HOME, separate from its login source")
  const executable = realpathSync(options.executable)
  const executableSha256 = sha(readFileSync(executable))
  const env: Record<string, string> = {
    ...options.env,
    HOME: owned,
    USERPROFILE: owned,
    XDG_CONFIG_HOME: join(owned, ".config"),
    XDG_DATA_HOME: join(owned, ".local", "share"),
    XDG_STATE_HOME: join(owned, ".local", "state"),
    XDG_CACHE_HOME: join(owned, ".cache"),
    NODE_COMPILE_CACHE: join(owned, ".cache", "native-compile"),
  }
  for (const key of Object.keys(env))
    if (
      /^(?:ANTHROPIC_|COPILOT_|OPENAI_|AZURE_OPENAI_|CLAUDE_|CODEX_|CURSOR_|GROK_|XAI_|GEMINI_|GOOGLE_|AWS_|BEDROCK_|VERTEX_|PI_CODING_|OPENCODE_)/.test(
        key,
      ) ||
      [
        "GH_TOKEN",
        "GITHUB_TOKEN",
        "QUALITYLAYER_PERSON_LOGIN_HOME",
        "QUALITYLAYER_PERSON_CLAUDE_LOGIN",
        "QUALITYLAYER_EXTRA_NATIVE_SOURCE_HOME",
        "AGENT_CLI_CREDENTIAL_STORE",
        "AGENT_CLI_WORKER_OPTIONS",
      ].includes(key)
    )
      delete env[key]
  const agyPrompt = agent === "antigravity" && options.agyPrompt
  if (agyPrompt) {
    for (const key of Object.keys(env)) if (/^(AGY_|ANTIGRAVITY_)/.test(key)) delete env[key]
    env.AGY_CLI_DISABLE_AUTO_UPDATE = "true"
    env.QUALITYLAYER_NO_BROWSER = "1"
    env.QUALITYLAYER_NO_COCKPIT = "1"
  }
  env[BINARY_VARIABLES[agent]] = executable
  const root = join(
    owned,
    { grok: ".grok", cursor: ".cursor", copilot: ".copilot", antigravity: ".gemini" }[agent],
  )
  if (existsSync(root)) throw new Error("Extra-agent native profile is not fresh")
  mkdirSync(root, { mode: 0o700 })
  const snapshot: Snapshot = {
    agent,
    source: [],
    executable: { path: executable, sha256: executableSha256 },
  }
  snapshots.set(owned, snapshot)
  const file = (path: string, value: unknown) =>
    writeFileSync(path, `${JSON.stringify(value)}\n`, { mode: 0o600 })
  let stage = "auth-source"
  let accountState: string | undefined
  try {
    if (agent === "grok") {
      const source = join(sourceHome, ".grok", "auth.json")
      const original = bytes(source)
      const value = object(JSON.parse(original.toString()))
      const entries = Object.values(value)
      const auth = entries.length === 1 ? object(entries[0]) : null
      if (
        auth?.auth_mode !== "oidc" ||
        typeof auth.key !== "string" ||
        !auth.key ||
        typeof auth.refresh_token !== "string" ||
        !auth.refresh_token ||
        typeof auth.expires_at !== "string" ||
        !Number.isFinite(Date.parse(auth.expires_at)) ||
        Date.parse(auth.expires_at) <= Date.now() + options.minimumLifetimeMs
      )
        throw new Error(
          "Grok QA requires one current selected OIDC login with enough lifetime; no refresh or alternate provider attempted",
        )
      snapshot.source.push(
        { path: source, sha256: sha(original) },
        witness(join(sourceHome, ".grok", "config.toml")),
      )
      const copy = join(root, "auth.json")
      file(copy, value)
      snapshot.copied = witness(copy)
      writeFileSync(join(root, "config.toml"), "", { mode: 0o600 })
      env.GROK_HOME = root
    } else if (agent === "cursor") {
      const source = join(sourceHome, ".cursor", "cli-config.json")
      const original = bytes(source)
      const identity = object(object(JSON.parse(original.toString())).authInfo)
      const read = dependencies.cursor ?? cursorAuth
      const auth = read(sourceHome)
      if (!auth.accessToken) throw new Error("Cursor QA requires the selected existing OAuth login")
      snapshot.source.push({ path: source, sha256: sha(original) })
      snapshot.cursor = { home: sourceHome, sha256: sha(JSON.stringify(auth)), read }
      file(join(root, "cli-config.json"), { authInfo: identity, channel: "static" })
      const copy = join(root, "auth.json")
      file(copy, auth)
      snapshot.copied = witness(copy)
      env.AGENT_CLI_CREDENTIAL_STORE = "file"
      env.CURSOR_CONFIG_DIR = root
    } else if (agent === "copilot") {
      // Its token is in the system keychain, or comes from the GitHub CLI's login in the real HOME,
      // which the owned HOME hides. The operator may hand one over as COPILOT_GITHUB_TOKEN: it stays in
      // this run's environment and is never written to a file.
      snapshot.source.push(witness(join(sourceHome, ".copilot", "config.json")))
      env.COPILOT_HOME = root
      env.COPILOT_AUTO_UPDATE = "false"
      const token = process.env.COPILOT_GITHUB_TOKEN
      if (token) env.COPILOT_GITHUB_TOKEN = token
    } else {
      if (!agyPrompt)
        snapshot.source.push(
          witness(join(sourceHome, ".gemini", "settings.json")),
          witness(join(sourceHome, ".gemini", "antigravity-cli", "settings.json")),
        )
      mkdirSync(join(root, "antigravity-cli"), { mode: 0o700 })
      file(join(root, "antigravity-cli", "settings.json"), {
        trustedWorkspaces: agyPrompt ? [repo] : [],
        // The small factory fixtures use Bun, often installed outside the sandbox in ~/.bun.
        ...(agyPrompt ? { permissions: { allow: [`read_file(${process.execPath})`] } } : {}),
      })
    }
    file(join(owned, "extra-native-auth-baseline.json"), {
      agent,
      source: snapshot.source,
      copied: snapshot.copied,
      cursorAuthSha256: snapshot.cursor?.sha256,
      executable: snapshot.executable,
    })
    stage = "candidate-native-install"
    await (dependencies.install ?? installCandidateNative)(agent, binary, owned, env)
    const openLogin =
      agyPrompt && process.platform === "darwin"
        ? () => openAntigravityLogin(sourceHome, owned, executable, env)
        : undefined
    if (openLogin) {
      stage = "agy-login-status"
      // Auto mode cannot invoke ioreg. Use the same Mac's ID as the test trial
      // (as in helpers/tmpRepo), only in memory. Shipped binaries ignore it.
      delete env.QUALITYLAYER_HARDWARE_UUID
      const uuid = await machineIdentity.macHardwareUuid()
      if (uuid) env.QUALITYLAYER_HARDWARE_UUID = uuid
    }
    using _login = openLogin?.()
    stage = "native-account-preflight"
    const account = await (dependencies.account ?? probeAccount)(
      realCtx({ cwd: repo, env }),
      agent,
      executable,
      env,
    )
    accountState = account.state
    if (account.state !== "signed-in" && agent !== "copilot")
      throw new Error(
        "Native login unavailable in owned HOME; no token capture, account switch or fallback attempted",
      )
    stage = "auth-continuity"
    if (!extraNativeContinuity(owned).unchanged)
      throw new Error(
        "Auth changed during native preflight; private profile retained before any provider turn",
      )
    const evidence: ExtraNativeProfile["evidence"] = {
      agent,
      home: owned,
      executable,
      executableSha256,
      accountState: accountState === "signed-in" ? "signed-in" : "unprobed",
      permission: options.permission,
      permMode,
      auth: openLogin
        ? "macOS login keychain via temporary link; no credential copy"
        : agent === "antigravity" || agent === "copilot"
          ? "native-system-keychain; no credential copy"
          : "selected OAuth copy; unchanged-only continuity; never copied back",
    }
    file(join(owned, "extra-native-profile.json"), evidence)
    return { env, permMode, evidence, openLogin }
  } catch {
    file(join(owned, "extra-native-profile.json"), {
      agent,
      home: owned,
      executable,
      executableSha256,
      prepared: false,
      retained: true,
      code: "extra-native-profile-unavailable",
      stage,
      ...(accountState ? { accountState } : {}),
    })
    throw new Error(`Extra ${agent} profile unavailable; owned preparation retained at ${home}`)
  }
}

/** No canonical auth writes: a mutation or unreadable witness retains the owned copy for Root. */
export function extraNativeContinuity(home: string): {
  unchanged: boolean
  retained: true
  code: string
} {
  const snapshot = snapshots.get(resolve(home))
  if (!snapshot) return { unchanged: false, retained: true, code: "extra-native-profile-missing" }
  try {
    const sources = [...snapshot.source, ...(snapshot.copied ? [snapshot.copied] : [])]
    if (
      sources.some((before) => witness(before.path).sha256 !== before.sha256) ||
      sha(readFileSync(snapshot.executable.path)) !== snapshot.executable.sha256
    )
      throw new Error("changed")
    if (
      snapshot.cursor &&
      sha(JSON.stringify(snapshot.cursor.read(snapshot.cursor.home))) !== snapshot.cursor.sha256
    )
      throw new Error("changed")
    if (
      snapshot.agent === "antigravity" &&
      [
        "auth.json",
        "oauth_creds.json",
        "credentials.json",
        "antigravity-cli/auth.json",
        "antigravity-cli/credentials.json",
      ].some((path) => existsSync(join(home, ".gemini", path)))
    )
      throw new Error("unexpected file auth")
    return { unchanged: true, retained: true, code: "extra-native-auth-unchanged" }
  } catch {
    return { unchanged: false, retained: true, code: "extra-native-auth-changed-or-unreadable" }
  }
}
