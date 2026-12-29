import { createHash } from "node:crypto"
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { isAbsolute, join, relative, resolve } from "node:path"
import { SKILL_NAME } from "../../src/core/install/skill-names.ts"
import { CODEX_NO_CONNECTORS } from "../../src/core/review/cross-command.ts"
import { fileMagic, fileSha256 } from "./native-file.ts"
import { assertSelectedReviewer, type SelectedReviewer } from "./native-profile-set.ts"
import { prepareClaudeAccount } from "./person-login.ts"

export type ProfileAgent = "claude-code" | "codex"
export const QUALIFICATION_EFFORT = "high"
export type ProfilePolicy = "qualification"
export function profileEffort(policy: ProfilePolicy = "qualification") {
  if (policy !== "qualification") throw new Error("Unknown native profile policy")
  return QUALIFICATION_EFFORT
}
export const WORKFLOW_TEST_MODELS = {
  "claude-code": "claude-sonnet-5-6",
  codex: "gpt-6.1-terra",
} as const
export const WORKFLOW_TEST_CONFIG = {
  addedModels: { codex: [WORKFLOW_TEST_MODELS.codex] },
  models: {
    "claude-code": { helpers: "sonnet", judge: "sonnet", design: "sonnet" },
    codex: {
      helpers: WORKFLOW_TEST_MODELS.codex,
      judge: WORKFLOW_TEST_MODELS.codex,
      design: WORKFLOW_TEST_MODELS.codex,
    },
  },
  secondOpinion: { models: { "claude-code": "sonnet", codex: WORKFLOW_TEST_MODELS.codex } },
} as const
export function workflowTestModel(agent: string): string | undefined {
  return agent === "claude-code" || agent === "codex" ? WORKFLOW_TEST_MODELS[agent] : undefined
}

export function claudeQualificationSettings(
  settings: Record<string, unknown>,
  policy: ProfilePolicy = "qualification",
): Record<string, unknown> & {
  effortLevel: string
  fastMode: boolean
  modelSettings: Record<string, Record<string, unknown>>
} {
  const configured = settings.modelSettings
  const models =
    configured && typeof configured === "object" && !Array.isArray(configured)
      ? (configured as Record<string, unknown>)
      : {}
  return {
    ...settings,
    effortLevel: profileEffort(policy),
    fastMode: false,
    modelSettings: Object.fromEntries(
      [...new Set([...Object.keys(models), "claude-opus-5-6", "claude-sonnet-5-6"])].map(
        (model) => [
          model,
          {
            ...(models[model] && typeof models[model] === "object" ? models[model] : {}),
            effortLevel: QUALIFICATION_EFFORT,
          },
        ],
      ),
    ),
  }
}
export type ToolPin = { agent: ProfileAgent; executable: string; sha256: string }
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex")

export type AccessOnlyBinding = {
  file: string
  sha256: string
  accountSha256: string
  deadline: number
}
export class AccessOnlyAdmissionError extends Error {
  constructor(
    readonly code: "expired" | "insufficient_lifetime",
    readonly binding: AccessOnlyBinding,
  ) {
    super(`Access-only native profile refused: ${code}`)
  }
}
type AccessAccount = {
  accountId: string
  subject: string
  expiresAt: number
  accessToken: string
  idToken?: string
  lastRefresh?: string
  policyText: string
  source: {
    credentialSha256: string
    configurationSha256: string
    policySha256: string
    capturedAt: number
  }
}
export type AccessOnlyEvidence = {
  mode: "access-token-only"
  capsuleSha256: string
  accountSha256: string
  deadline: number
  expiresAt: number
  accounts: { agent: ProfileAgent; identitySha256: string; source: AccessAccount["source"] }[]
  files: { path: string; sha256: string }[]
  absent: string[]
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid access-only fixture record")
  return value as Record<string, unknown>
}

function exactKeys(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    throw new Error("Unexpected access-only fixture field")
}

function claims(token: string): Record<string, unknown> {
  try {
    const parts = token.split(".")
    if (parts.length !== 3 || parts.some((part) => !part)) throw new Error("invalid")
    return object(JSON.parse(Buffer.from(parts[1] as string, "base64url").toString("utf8")))
  } catch {
    throw new Error("Invalid access-only token claims")
  }
}

/** The digest is Root's reviewed binding; parsing claims does not verify a JWT signature. */
export function readAccessOnly(
  binding: AccessOnlyBinding,
  now = Date.now(),
  expected: readonly ProfileAgent[] = ["claude-code", "codex"],
) {
  if (expected.join() !== "claude-code,codex" && expected.join() !== "codex")
    throw new Error("Unsupported native account selection")
  if (
    !isAbsolute(binding.file) ||
    realpathSync(binding.file) !== binding.file ||
    !/^[a-f0-9]{64}$/.test(binding.sha256) ||
    !/^[a-f0-9]{64}$/.test(binding.accountSha256) ||
    !Number.isSafeInteger(binding.deadline)
  )
    throw new Error("Invalid access-only fixture binding")
  const stat = statSync(binding.file)
  if (
    !stat.isFile() ||
    stat.size > 128 * 1024 ||
    (stat.mode & 0o077) !== 0 ||
    (process.getuid && stat.uid !== process.getuid())
  )
    throw new Error("Access-only capsule must be an owner-only bounded file")
  const bytes = readFileSync(binding.file)
  if (sha(bytes) !== binding.sha256) throw new Error("Access-only capsule changed")
  let value: Record<string, unknown>
  try {
    value = object(JSON.parse(bytes.toString("utf8")))
  } catch {
    throw new Error("Invalid access-only capsule")
  }
  exactKeys(value, ["schema", "profiles"])
  if (value.schema !== 1) throw new Error("Unsupported access-only capsule")
  const profiles = object(value.profiles)
  if (Object.keys(profiles).sort().join() !== [...expected].sort().join())
    throw new Error(
      expected.length === 2
        ? "Access-only qualification requires both native accounts"
        : "Access-only qualification requires the declared native accounts",
    )
  for (const agent of expected) {
    const account = object(profiles[agent])
    exactKeys(account, [
      "accountId",
      "subject",
      "expiresAt",
      "accessToken",
      "idToken",
      "lastRefresh",
      "policyText",
      "source",
    ])
    for (const key of ["accountId", "subject", "accessToken", "policyText"])
      if (typeof account[key] !== "string" || !(account[key] as string).trim())
        throw new Error("Access-only account identity, token and policy are required")
    if (!Number.isSafeInteger(account.expiresAt)) throw new Error("Invalid access-only expiry")
    const source = object(account.source)
    exactKeys(source, ["credentialSha256", "configurationSha256", "policySha256", "capturedAt"])
    if (
      !/^[a-f0-9]{64}$/.test(String(source.credentialSha256)) ||
      !/^[a-f0-9]{64}$/.test(String(source.configurationSha256)) ||
      source.policySha256 !== sha(account.policyText as string) ||
      !Number.isSafeInteger(source.capturedAt) ||
      (source.capturedAt as number) > now ||
      (source.capturedAt as number) <= 0
    )
      throw new Error("Access-only source provenance is invalid")
    if (agent === "codex") {
      if (typeof account.idToken !== "string") throw new Error("Codex ID token is required")
      if (
        typeof account.lastRefresh !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
          account.lastRefresh,
        ) ||
        !Number.isFinite(Date.parse(account.lastRefresh)) ||
        Date.parse(account.lastRefresh) <= 0 ||
        Date.parse(account.lastRefresh) > (source.capturedAt as number)
      )
        throw new Error("Codex requires an actual captured last_refresh timestamp")
      for (const token of [account.idToken, account.accessToken as string]) {
        const parsed = claims(token)
        const auth = object(parsed["https://api.openai.com/auth"])
        if (
          parsed.sub !== account.subject ||
          auth.chatgpt_account_id !== account.accountId ||
          (token === account.accessToken &&
            (typeof parsed.exp !== "number" || parsed.exp * 1000 < (account.expiresAt as number)))
        )
          throw new Error("Codex access-only account or expiry does not match its bound claims")
      }
      let policy: Record<string, unknown>
      try {
        policy = Bun.TOML.parse(account.policyText as string) as Record<string, unknown>
      } catch {
        throw new Error("Invalid access-only Codex policy")
      }
      exactKeys(policy, [
        "model",
        "model_reasoning_effort",
        "service_tier",
        "cli_auth_credentials_store",
        "model_provider",
        "forced_login_method",
        "forced_chatgpt_workspace_id",
        "approval_policy",
        "approvals_reviewer",
        "sandbox_mode",
        "sandbox_workspace_write",
        "default_permissions",
        "permissions",
        "agents",
      ])
      if (policy.agents !== undefined) {
        const agents = object(policy.agents)
        exactKeys(agents, ["default_subagent_reasoning_effort"])
        if (agents.default_subagent_reasoning_effort !== QUALIFICATION_EFFORT)
          throw new Error("Access-only subagent effort must match qualification effort")
      }
      if (
        policy.cli_auth_credentials_store !== undefined &&
        policy.cli_auth_credentials_store !== "file"
      )
        throw new Error("Access-only Codex projection requires the existing file credential store")
      if (
        (policy.model_provider !== undefined && policy.model_provider !== "openai") ||
        (policy.forced_login_method !== undefined && policy.forced_login_method !== "chatgpt") ||
        (policy.forced_chatgpt_workspace_id !== undefined &&
          policy.forced_chatgpt_workspace_id !== account.accountId)
      )
        throw new Error("Codex access-only account conflicts with the selected provider policy")
    } else {
      let policy: Record<string, unknown>
      try {
        policy = object(JSON.parse(account.policyText as string))
      } catch {
        throw new Error("Invalid access-only Claude policy")
      }
      exactKeys(policy, ["permissions", "model", "effortLevel", "modelSettings"])
      if (account.idToken !== undefined || account.lastRefresh !== undefined)
        throw new Error("Unexpected Claude token metadata")
    }
  }
  const accountSha256 = sha(
    JSON.stringify(
      [...expected].sort().map((agent) => {
        const account = profiles[agent] as AccessAccount
        return {
          agent,
          accountId: account.accountId,
          subject: account.subject,
          source: account.source,
        }
      }),
    ),
  )
  if (accountSha256 !== binding.accountSha256)
    throw new Error("Access-only accounts differ from the reviewed account receipt")
  const expiresAt = Math.min(
    ...Object.values(profiles).map((value) => (value as AccessAccount).expiresAt),
  )
  if (binding.deadline <= now || expiresAt <= now)
    throw new AccessOnlyAdmissionError("expired", binding)
  if (expiresAt < binding.deadline)
    throw new AccessOnlyAdmissionError("insufficient_lifetime", binding)
  return profiles as unknown as Record<ProfileAgent, AccessAccount>
}

export function assertAccessOnly(evidence: AccessOnlyEvidence, now = Date.now()) {
  if (now >= evidence.deadline || now >= evidence.expiresAt)
    throw new AccessOnlyAdmissionError("expired", {
      file: evidence.files[0]?.path ?? "",
      sha256: evidence.capsuleSha256,
      accountSha256: evidence.accountSha256,
      deadline: evidence.deadline,
    })
  for (const file of evidence.files)
    if (realpathSync(file.path) !== file.path || sha(readFileSync(file.path)) !== file.sha256)
      throw new Error("Access-only profile changed; the session was not started")
  if (evidence.absent.some((file) => existsSync(file)))
    throw new Error("A refreshable Claude credential file appeared in the access-only profile")
}

export function assertPinnedTools(tools: ToolPin[]): void {
  if (
    !tools.length ||
    tools.length > 2 ||
    new Set(tools.map((tool) => tool.agent)).size !== tools.length ||
    tools.some((tool) => tool.agent !== "codex" && tool.agent !== "claude-code")
  )
    throw new Error("Qualification requires one or two distinct native tool pins")
  for (const tool of tools) {
    try {
      if (
        realpathSync(tool.executable) !== tool.executable ||
        fileSha256(tool.executable) !== tool.sha256
      )
        throw new Error("changed")
    } catch {
      throw new Error(
        `Pinned native ${tool.agent} changed after profile preparation; the session was not started`,
      )
    }
  }
}

export function codexConfig(
  personal: Record<string, unknown>,
  env: Record<string, string | undefined>,
  execution: ProfilePolicy = "qualification",
): string {
  const pinned: Record<string, string | undefined> = {
    model: env.QUALITYLAYER_BENCH_CODEX_MODEL,
    model_reasoning_effort: profileEffort(execution),
  }
  const kept = Object.keys(pinned).flatMap((key) => {
    const value = pinned[key] || personal[key]
    return typeof value === "string" ? [`${key} = ${JSON.stringify(value)}`] : []
  })
  const taskTools =
    personal.tools && typeof personal.tools === "object" && !Array.isArray(personal.tools)
      ? (personal.tools as Record<string, unknown>)
      : {}
  const planTool = taskTools.update_plan
  const planEnabled =
    planTool && typeof planTool === "object" && !Array.isArray(planTool)
      ? (planTool as Record<string, unknown>).enabled
      : undefined
  const permissions = Object.fromEntries(
    [
      "model_provider",
      "model_providers",
      "forced_login_method",
      "forced_chatgpt_workspace_id",
      "approval_policy",
      "approvals_reviewer",
      "sandbox_mode",
      "sandbox_workspace_write",
      "default_permissions",
      "permissions",
    ]
      .filter((key) => personal[key] !== undefined)
      .map((key) => [key, personal[key]]),
  )
  const policy =
    Bun.TOML.stringify({
      ...permissions,
      ...(typeof planEnabled === "boolean"
        ? { tools: { update_plan: { enabled: planEnabled } } }
        : {}),
      agents: { default_subagent_reasoning_effort: profileEffort(execution) },
    })?.trim() ?? ""
  return `${[...kept, 'cli_auth_credentials_store = "file"', ...(policy ? [policy] : [])].join("\n")}\n`
}

/** Both first and resumed headless sessions read their scoped native policy. */
export function profileCommand(
  agent: ProfileAgent,
  executable: string,
  repo: string,
  prompt: string,
  resume: string | null,
  model?: string,
  policy: ProfilePolicy = "qualification",
): string[] {
  const modelArgs = model ? ["--model", model] : []
  return agent === "claude-code"
    ? [
        executable,
        "-p",
        prompt,
        ...(resume ? ["--resume", resume] : []),
        "--setting-sources",
        "user,project,local",
        "--output-format",
        "stream-json",
        "--verbose",
        "--effort",
        profileEffort(policy),
        ...modelArgs,
      ]
    : resume
      ? [
          executable,
          "exec",
          "resume",
          "--json",
          ...CODEX_NO_CONNECTORS,
          ...modelArgs,
          resume,
          prompt,
        ]
      : [executable, "exec", "--json", ...CODEX_NO_CONNECTORS, "-C", repo, ...modelArgs, prompt]
}

export function profileEnvironment(
  home: string,
  inherited: Record<string, string>,
  policy: ProfilePolicy = "qualification",
): Record<string, string> {
  const env: Record<string, string> = {
    ...inherited,
    HOME: home,
    USERPROFILE: home,
    CODEX_HOME: join(home, ".codex"),
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    PI_CODING_AGENT_DIR: join(home, ".pi", "agent"),
    PI_CODING_AGENT_SESSION_DIR: join(home, ".pi", "sessions"),
    OPENCODE_CONFIG_DIR: join(home, ".config", "opencode"),
    OPENCODE_DB: join(home, ".local", "share", "opencode", "opencode.db"),
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_STATE_HOME: join(home, ".local", "state"),
    XDG_CACHE_HOME: join(home, ".cache"),
    CLAUDE_CODE_DISABLE_FAST_MODE: "1",
    CLAUDE_CODE_EFFORT_LEVEL: profileEffort(policy),
  }
  for (const key of ["CLAUDE_CODE_PLUGIN_DIRS", "CLAUDE_PLUGIN_ROOT", "CLAUDE_ENV_FILE"])
    delete env[key]
  for (const name of ["CLAUDE", "CODEX"]) {
    const pinned = inherited[`QUALITYLAYER_RELEASE_${name}`]
    if (pinned) env[`QUALITYLAYER_${name}_BIN`] = pinned
  }
  env.PATH = `${join(home, "native-bin")}:${inherited.PATH ?? ""}`
  return env
}

function json(path: string): Record<string, unknown> {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {}
}

export function directExecutable(path: string): string {
  if (!isAbsolute(path))
    throw new Error(
      "Pin the native agent with QUALITYLAYER_RELEASE_CLAUDE/CODEX to an absolute executable",
    )
  const executable = realpathSync(path)
  const magic = fileMagic(executable)
  if (
    ![
      "7f454c46",
      "feedface",
      "cefaedfe",
      "feedfacf",
      "cffaedfe",
      "cafebabe",
      "bebafeca",
      "cafebabf",
      "bfbafeca",
    ].includes(magic) &&
    !magic.startsWith("4d5a")
  )
    throw new Error("Qualification requires a direct native executable, not a launcher script")
  return executable
}

function textFiles(home: string, roots: string[]): { path: string; sha256: string }[] {
  const files: { path: string; sha256: string }[] = []
  const visit = (path: string) => {
    if (!existsSync(path)) return
    const physical = realpathSync(path)
    if (relative(home, physical).startsWith("..") || lstatSync(path).isSymbolicLink())
      throw new Error("Side installation escaped its owned profile")
    if (lstatSync(path).isDirectory()) {
      for (const name of readdirSync(path).sort()) visit(join(path, name))
    } else files.push({ path: relative(home, path), sha256: sha(readFileSync(path)) })
  }
  for (const path of roots) visit(path)
  return files
}

/** Install runs before account material is copied and cannot reach a personal native config. */
export function effectiveProfilePolicy(agent: ProfileAgent, text: string, policy: ProfilePolicy) {
  const parsed = agent === "codex" ? Bun.TOML.parse(text) : JSON.parse(text)
  const effort = agent === "codex" ? parsed.model_reasoning_effort : parsed.effortLevel
  const subagentEffort =
    agent === "codex" ? parsed.agents?.default_subagent_reasoning_effort : undefined
  if (
    effort !== profileEffort(policy) ||
    (agent === "codex" && (parsed.service_tier !== undefined || subagentEffort !== effort)) ||
    (agent === "claude-code" && parsed.fastMode !== false)
  )
    throw new Error("Written native configuration differs from the selected execution policy")
  return {
    policy,
    model: typeof parsed.model === "string" ? parsed.model : null,
    effort: String(effort),
    fast: false as const,
    ...(subagentEffort === undefined ? {} : { subagentEffort: String(subagentEffort) }),
  }
}

export async function prepareProfile(options: {
  agent: ProfileAgent
  home: string
  repo: string
  executable: string
  env: Record<string, string>
  binary?: string
  account?: typeof prepareClaudeAccount
  accessOnly?: AccessOnlyBinding
  reviewer?: SelectedReviewer
  policy?: ProfilePolicy
}) {
  const { agent, repo, binary } = options
  const execution = options.policy ?? "qualification"
  const accessAgents: readonly ProfileAgent[] = options.reviewer
    ? ["codex"]
    : ["claude-code", "codex"]
  if (options.reviewer) {
    if (agent !== "codex" || !binary || !options.accessOnly)
      throw new Error("Selected reviewer requires a binary-installed access-only Codex lead")
    assertSelectedReviewer(options.reviewer, { home: options.home, repo, binary, env: options.env })
  }
  const access = options.accessOnly
    ? readAccessOnly(options.accessOnly, Date.now(), accessAgents)
    : undefined
  if (
    access &&
    [
      "ANTHROPIC_API_KEY",
      "ANTHROPIC_AUTH_TOKEN",
      "ANTHROPIC_BASE_URL",
      "CLAUDE_CODE_USE_BEDROCK",
      "CLAUDE_CODE_USE_VERTEX",
      "CLAUDE_CODE_USE_FOUNDRY",
      "OPENAI_API_KEY",
      "OPENAI_BASE_URL",
      "CODEX_API_KEY",
      "CODEX_ACCESS_TOKEN",
      "CLAUDE_CODE_OAUTH_TOKEN",
    ].some((key) => options.env[key])
  )
    throw new Error(
      "Access-only qualification refuses inherited alternative auth or provider overrides",
    )
  const requestedHome = resolve(options.home)
  const personalHome = options.env.QUALITYLAYER_PERSON_LOGIN_HOME ?? options.env.HOME
  const physicalPersonal =
    personalHome && existsSync(personalHome) ? realpathSync(personalHome) : personalHome
  if (!personalHome || !physicalPersonal || requestedHome === resolve(physicalPersonal))
    throw new Error("Qualification requires a separate temporary HOME")
  const executable = directExecutable(options.executable)
  const tools = [{ agent, executable, sha256: fileSha256(executable) }]
  const other = agent === "codex" ? "CLAUDE" : "CODEX"
  const otherPin = options.env[`QUALITYLAYER_RELEASE_${other}`]
  if (binary && !otherPin && !options.reviewer)
    throw new Error(
      "Normal automatic review requires both declared native tools and owned profiles",
    )
  if (otherPin && !options.reviewer) {
    const path = directExecutable(otherPin)
    tools.push({
      agent: other === "CLAUDE" ? "claude-code" : "codex",
      executable: path,
      sha256: fileSha256(path),
    })
  }
  mkdirSync(requestedHome, { recursive: true, mode: 0o700 })
  const home = realpathSync(requestedHome)
  if (home === resolve(physicalPersonal))
    throw new Error("Qualification requires a separate temporary HOME")
  const env = profileEnvironment(home, options.env, execution)
  const shadow = join(home, "access-source")
  if (access) {
    if (existsSync(shadow)) throw new Error("Access-only source shadow must start empty")
    for (const agent of accessAgents) {
      const dir = join(shadow, agent === "codex" ? ".codex" : ".claude")
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeFileSync(
        join(dir, agent === "codex" ? "config.toml" : "settings.json"),
        access[agent].policyText,
        { mode: 0o600 },
      )
    }
    const account = access.codex
    writeFileSync(
      join(shadow, ".codex", "auth.json"),
      JSON.stringify({
        auth_mode: "chatgptAuthTokens",
        OPENAI_API_KEY: null,
        tokens: {
          id_token: account.idToken,
          access_token: account.accessToken,
          refresh_token: "",
          account_id: account.accountId,
        },
        last_refresh: account.lastRefresh,
      }),
      { mode: 0o600 },
    )
  }
  if (!binary) env.QUALITYLAYER_HOME = join(home, ".qualitylayer")
  const nativeDir =
    agent === "codex" ? (env.CODEX_HOME as string) : (env.CLAUDE_CONFIG_DIR as string)
  const nativeDirs = tools.map((tool) => join(home, tool.agent === "codex" ? ".codex" : ".claude"))
  if (nativeDirs.some((path) => existsSync(path)))
    throw new Error("Qualification native profiles must start empty")
  for (const path of nativeDirs) mkdirSync(path, { recursive: true, mode: 0o700 })
  const pinDir = join(home, "native-bin")
  mkdirSync(pinDir)
  for (const tool of tools) {
    symlinkSync(tool.executable, join(pinDir, tool.agent === "codex" ? "codex" : "claude"))
    env[tool.agent === "codex" ? "QUALITYLAYER_CODEX_BIN" : "QUALITYLAYER_CLAUDE_BIN"] =
      tool.executable
  }
  let installation: {
    binarySha256: string
    launcherSha256: string
    files: ReturnType<typeof textFiles>
  } | null = null
  if (binary) {
    const installedState = join(home, ".qualitylayer")
    const installerEnv: Record<string, string> = {
      ...env,
      QUALITYLAYER_HOME: installedState,
      QUALITYLAYER_NO_BROWSER: "1",
      QUALITYLAYER_NO_COCKPIT: "1",
      QUALITYLAYER_TELEMETRY: "0",
    }
    for (const key of [
      "CLAUDE_CODE_OAUTH_TOKEN",
      "ANTHROPIC_API_KEY",
      "OPENAI_API_KEY",
      "CODEX_API_KEY",
    ])
      delete installerEnv[key]
    const child = Bun.spawn([binary, "install", "--refresh", "--cli-only", "--json"], {
      cwd: repo,
      env: installerEnv,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    })
    const timer = setTimeout(() => child.kill(), 60_000)
    let code: number, output: string, diagnostic: string
    try {
      const values = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ])
      code = values[0]
      output = values[1]
      diagnostic = values[2]
    } finally {
      clearTimeout(timer)
    }
    writeFileSync(
      join(home, "native-install.json"),
      JSON.stringify({
        binarySha256: fileSha256(binary),
        code,
        stdoutSha256: sha(output),
        stderrSha256: sha(diagnostic),
      }),
    )
    writeFileSync(join(home, "native-install.stdout"), output, { mode: 0o600 })
    writeFileSync(join(home, "native-install.stderr"), diagnostic, { mode: 0o600 })
    if (code !== 0 || JSON.parse(output).ok !== true)
      throw new Error("The selected binary could not install its isolated native integration")
    const launcher = join(installedState, "bin", "qualitylayer")
    const binarySha256 = fileSha256(binary)
    const launcherSha256 = fileSha256(launcher)
    if (binarySha256 !== launcherSha256)
      throw new Error("Installed side launcher differs from selected binary")
    const skillRoots = tools.map((tool) =>
      join(home, tool.agent === "codex" ? ".agents" : ".claude", "skills"),
    )
    for (const [index, skills] of skillRoots.entries()) {
      const emitted = readdirSync(skills, { withFileTypes: true }).filter(
        (entry) =>
          entry.isDirectory() &&
          entry.name.startsWith("ql-") &&
          existsSync(join(skills, entry.name, "SKILL.md")),
      )
      if (emitted.length < 4 || !emitted.some((entry) => entry.name === SKILL_NAME))
        throw new Error("Side installer omitted its native skills for a declared agent")
      if (
        tools[index]?.agent === "codex" &&
        !existsSync(join(skills, SKILL_NAME, "agents", "openai.yaml"))
      )
        throw new Error("Side installer emitted no Codex invocation policy")
    }
    installation = {
      binarySha256,
      launcherSha256,
      files: textFiles(home, [
        ...skillRoots,
        join(installedState, "mod"),
        ...nativeDirs.flatMap((dir) => [
          join(dir, "hooks.json"),
          join(dir, "settings.json"),
          join(dir, "config.toml"),
        ]),
        join(home, ".claude.json"),
      ]),
    }
  }
  const nativeArgs: Partial<Record<ProfileAgent, string[]>> = {}
  if (installation && tools.some((tool) => tool.agent === "claude-code")) {
    const skills = join(home, ".claude", "skills")
    if (realpathSync(skills) !== skills || lstatSync(skills).isSymbolicLink())
      throw new Error("Installed Claude skills must remain in their exact owned directory")
    nativeArgs["claude-code"] = ["--add-dir", skills]
  }
  const profiles: {
    agent: ProfileAgent
    config: string
    policySha256: string
    configuration: ReturnType<typeof textFiles>
    payload: ReturnType<typeof textFiles>
    execution: {
      policy: ProfilePolicy
      model: string | null
      effort: string
      fast: false
      subagentEffort?: string
    }
  }[] = []
  for (const tool of tools) {
    const agent = tool.agent
    const nativeDir = join(home, agent === "codex" ? ".codex" : ".claude")
    let policy: string
    if (agent === "codex") {
      const personal = access
        ? join(shadow, ".codex")
        : (options.env.CODEX_HOME ?? join(personalHome, ".codex"))
      const source = join(personal, "config.toml")
      const selected = codexConfig(
        existsSync(source)
          ? (Bun.TOML.parse(readFileSync(source, "utf8")) as Record<string, unknown>)
          : {},
        options.env,
        execution,
      )
      const installed = join(nativeDir, "config.toml")
      const extra = existsSync(installed)
        ? (Bun.TOML.parse(readFileSync(installed, "utf8")) as Record<string, unknown>)
        : {}
      // Keep only side-installed hook/MCP wiring alongside the captured native policy.
      policy = selected
      const wiring = Object.fromEntries(
        ["features", "mcp_servers", "hooks"]
          .filter((key) => extra[key] !== undefined)
          .map((key) => [key, extra[key]]),
      )
      writeFileSync(installed, `${selected}${Bun.TOML.stringify(wiring) ?? ""}`, { mode: 0o600 })
      cpSync(join(personal, "auth.json"), join(nativeDir, "auth.json"))
      chmodSync(join(nativeDir, "auth.json"), 0o600)
    } else {
      const personal = access
        ? join(shadow, ".claude")
        : (options.env.CLAUDE_CONFIG_DIR ?? join(personalHome, ".claude"))
      const settings = json(join(personal, "settings.json"))
      const selected = claudeQualificationSettings(
        Object.fromEntries(
          ["permissions", "model", "effortLevel", "modelSettings"]
            .filter((key) => settings[key] !== undefined)
            .map((key) => [key, settings[key]]),
        ),
        execution,
      )
      policy = JSON.stringify(selected)
      const target = join(nativeDir, "settings.json")
      writeFileSync(target, JSON.stringify({ ...json(target), ...selected }), { mode: 0o600 })
      const account = access
        ? { method: "oauth" as const, token: access["claude-code"].accessToken }
        : await (options.account ?? prepareClaudeAccount)(nativeDir, personalHome, personal)
      if (account.method === "oauth" && !existsSync(join(nativeDir, ".credentials.json")))
        env.CLAUDE_CODE_OAUTH_TOKEN = account.token
      else delete env.CLAUDE_CODE_OAUTH_TOKEN
    }
    profiles.push({
      agent,
      config: nativeDir,
      policySha256: sha(policy),
      execution: effectiveProfilePolicy(
        agent,
        readFileSync(join(nativeDir, agent === "codex" ? "config.toml" : "settings.json"), "utf8"),
        execution,
      ),
      configuration: textFiles(home, [
        join(nativeDir, agent === "codex" ? "config.toml" : "settings.json"),
        join(nativeDir, "hooks.json"),
        ...(agent === "claude-code" ? [join(home, ".claude.json")] : []),
      ]),
      payload:
        installation?.files.filter((file) =>
          agent === "codex"
            ? file.path.startsWith(".agents/") || file.path.startsWith(".codex/")
            : file.path.startsWith(".claude") || file.path.startsWith(".qualitylayer/mod/"),
        ) ?? [],
    })
  }
  const selectedProfile = profiles.find(
    (profile) => profile.agent === agent,
  ) as (typeof profiles)[number]
  const accessOnly: AccessOnlyEvidence | null =
    access && options.accessOnly
      ? {
          mode: "access-token-only",
          capsuleSha256: options.accessOnly.sha256,
          accountSha256: options.accessOnly.accountSha256,
          deadline: options.accessOnly.deadline,
          expiresAt: Math.min(...accessAgents.map((agent) => access[agent].expiresAt)),
          accounts: tools.map(({ agent }) => ({
            agent,
            identitySha256: sha(`${access[agent].subject}\0${access[agent].accountId}`),
            source: access[agent].source,
          })),
          files: [
            { path: options.accessOnly.file, sha256: options.accessOnly.sha256 },
            ...textFiles(home, [
              shadow,
              ...nativeDirs.flatMap((dir) =>
                dir.endsWith(".codex")
                  ? [join(dir, "auth.json"), join(dir, "config.toml")]
                  : [join(dir, "settings.json")],
              ),
            ]).map((file) => ({ path: join(home, file.path), sha256: file.sha256 })),
          ],
          absent: [
            join(home, ".claude", ".credentials.json"),
            join(shadow, ".claude", ".credentials.json"),
          ],
        }
      : null
  if (accessOnly) assertAccessOnly(accessOnly)
  return {
    env,
    executable,
    nativeArgs,
    evidence: {
      mode: binary ? "binary-installed-native-profile" : "plain-native-profile",
      home,
      config: nativeDir,
      executable,
      executableSha256: fileSha256(executable),
      tools,
      policySha256: selectedProfile.policySha256,
      profiles,
      permissionOverride: null,
      nativeArgs,
      accessOnly,
      installation,
      configuration: selectedProfile.configuration,
    },
  }
}
