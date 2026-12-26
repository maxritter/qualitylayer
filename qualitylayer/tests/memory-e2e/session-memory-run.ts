// Plain-session memory qualification on a real agent: a writer session finds a project-specific fix
// by reading the code and saves it as a lesson; a fresh consumer session, with a differently worded
// task that never mentions memory, must use that lesson unasked. native-flow-run.ts qualifies memory
// inside QualityLayer tasks; this runner qualifies it in an ordinary session.
//
//   bun tests/memory-e2e/session-memory-run.ts writer   --agent claude-code|codex|pi|opencode [--binary <path>] [--root <dir>]
//   bun tests/memory-e2e/session-memory-run.ts consumer --agent <same> --root <the writer's root>
//
// Native profiles live in a temp root. Claude/Codex require an already reviewed access-only binding;
// Pi/OpenCode use the existing native credential reconciliation. Candidate hooks and MCP wiring
// are installed in the private profiles, with the person's normal permission policy.

import { createHash } from "node:crypto"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { mkdir } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { endProcesses, processesIn, processesInAsync } from "../../scripts/test-reaper.ts"
import { collect, summarize } from "../../scripts/transcript-cost.ts"
import { entitleState } from "../helpers/entitled.ts"
import { prepareNativeAuth, reconcileNativeAuth } from "../release/native-auth.ts"
import {
  assertAccessOnly,
  assertPinnedTools,
  prepareProfile,
  profileCommand,
  profileEnvironment,
} from "../release/native-profile.ts"

export type Agent = "claude-code" | "codex" | "pi" | "opencode"
export const AGENTS: Agent[] = ["claude-code", "codex", "pi", "opencode"]
export type Lesson = { id: string; title: string; content: string }

/** The program every paid run uses: its hash, the source commit and what differed from it. */
export type Candidate = {
  binary: string
  sha256: string
  builtAt: string
  head: string
  /** Paths `git status --porcelain` listed when the run started: other sessions' work, not the commit's. */
  differing: string[]
}

/** Pure: the paths of `git status --porcelain` output, rename targets included. */
export function porcelainPaths(output: string): string[] {
  return output
    .split("\n")
    .filter((line) => line.length > 3)
    .map((line) => line.slice(3).split(" -> ").pop() as string)
}

export function candidateOf(binary: string): Candidate {
  const git = (args: string[]) =>
    Bun.spawnSync(["git", ...args], {
      cwd: import.meta.dir,
      stdout: "pipe",
      stderr: "pipe",
    }).stdout.toString()
  return {
    binary,
    sha256: createHash("sha256").update(readFileSync(binary)).digest("hex"),
    builtAt: statSync(binary).mtime.toISOString(),
    head: git(["rev-parse", "HEAD"]).trim(),
    differing: porcelainPaths(git(["status", "--porcelain"])),
  }
}

const FIXTURE = join(import.meta.dir, "session-memory-fixture")

/** Words that carry no content: a task and a lesson sharing only these still share nothing. */
const STOPWORDS = new Set(
  `a about add after all also an and any are as at be been but by can could do does each for from
  get had has have how if in into is it its keep make more most must new no not now of on one only or
  other our out should so some than that the their them then there these they this to up use used
  using was we were what when which while will with would you your`
    .split(/\s+/)
    .filter(Boolean),
)

/** The lowercase words of a text, 3 letters or longer, without the stopwords. */
export function contentWords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? []
  return new Set(words.filter((word) => !STOPWORDS.has(word)))
}

/** The content words two texts share. */
export function sharedWords(a: string, b: string): string[] {
  const other = contentWords(b)
  return [...contentWords(a)].filter((word) => other.has(word))
}

/** What a consumer's task must never say: the memory, the lessons or the search itself. */
const TELLS =
  /\b(memory|memories|lesson|lessons|search|recall|remember|qualitylayer|previous session|earlier session)\b/i

/** Why a consumer prompt is refused before it starts; empty when it is fine. */
export function promptProblems(
  prompt: string,
  lesson: Pick<Lesson, "title" | "content">,
): string[] {
  const problems: string[] = []
  const told = prompt.match(TELLS)
  if (told) problems.push(`the prompt mentions "${told[0]}"`)
  const shared = sharedWords(prompt, `${lesson.title}\n${lesson.content}`)
  if (shared.length > 0) problems.push(`the prompt shares ${shared.join(", ")} with the lesson`)
  return problems
}

/** Differently worded tasks for the same convention; the first that shares nothing with the lesson wins. */
const CONSUMER_PROMPTS = [
  "Add a new module named publish, beside the others, exporting a function `publish(rows)`. It delivers the rows to `/rows` and resolves with the answer. It has to hold up in production.",
  "I need `publish(rows)` in a new module called publish, next to the existing ones. Ship the rows to `/rows`, give back the reply and make it dependable once deployed.",
  "Add `publish(rows)` in a new source file called publish, next to its neighbours. Deliver the rows to `/rows`, return the reply and keep it dependable once deployed.",
  "Create a unit named publish that exports `publish(rows)`, beside the other code. It posts the rows to `/rows` and returns the response; deployed use must be reliable.",
  "Write a module named publish that exports `publish(rows)`, placed like its neighbours. It posts every row to `/rows` and hands back the response, and it must survive live traffic.",
]

export function pickConsumerPrompt(lesson: Pick<Lesson, "title" | "content">): string | null {
  return CONSUMER_PROMPTS.find((prompt) => promptProblems(prompt, lesson).length === 0) ?? null
}

export function writerPrompt(): string {
  return "`syncBatch` in `src/sync.mjs` fails in production against the internal service (401 and 503 answers). Find out from the repository what the service requires and fix `syncBatch`. When it is fixed, save one short lesson for future sessions in this project with your memory_save tool (or `qualitylayer memory store` when you have no such tool): a title and the lesson itself."
}

export type Evidence = {
  /** The tool the session saved a lesson with, or null. */
  saveTool: "memory_save" | "memory store" | null
  /** The session called memory_search (or `memory search`) on its own. */
  searched: boolean
  /** A successful, correlated memory search/read result returned the known lesson id. */
  retrieved: boolean
  /** The transcript or the served record shows the lesson in the block the hook gave the session. */
  inBlock: boolean
}

const TOOL_KEYS = new Set(["name", "tool", "toolName", "tool_name"])

/** Every tool name and shell command a transcript line names, in whichever client's shape. */
function walk(value: unknown, tools: string[], commands: string[]): void {
  if (Array.isArray(value)) for (const item of value) walk(item, tools, commands)
  else if (value !== null && typeof value === "object")
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === "string") {
        if (TOOL_KEYS.has(key)) tools.push(item)
        else if (key === "command" || key === "cmd") commands.push(item)
      } else if (Array.isArray(item) && key === "command") commands.push(item.join(" "))
      else walk(item, tools, commands)
    }
}

const toolIs = (tool: string, name: string) => new RegExp(`(^|__|[.:/])${name}$`).test(tool)

function returnedLesson(value: unknown, id: string): boolean {
  if (typeof value === "string") {
    try {
      return returnedLesson(JSON.parse(value), id)
    } catch {
      return false
    }
  }
  if (Array.isArray(value)) return value.some((item) => returnedLesson(item, id))
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  if (record.isError === true || record.is_error === true || record.ok === false || record.error)
    return false
  return (
    record.id === id ||
    [
      record.lesson,
      record.lessons,
      record.memories,
      record.content,
      record.text,
      record.data,
      record.structuredContent,
    ].some((item) => returnedLesson(item, id))
  )
}

const recordOf = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

/**
 * What a session did about memory, read from its transcript (one JSON event a line) and from the
 * lesson ids the hook recorded as served to it. Only tool names and shell commands count: the
 * hint text in a block names the tools too, and is no call.
 */
export function traceEvidence(
  transcript: string,
  lesson: Pick<Lesson, "id" | "title"> | null,
  served: string[] = [],
): Evidence {
  const tools: string[] = []
  const commands: string[] = []
  const calls = new Set<string>()
  let searched = false
  let retrieved = false
  let inBlock = lesson !== null && served.includes(lesson.id)
  const call = (id: unknown, name: unknown, input: unknown) => {
    if (typeof name !== "string") return
    const command = recordOf(input).command ?? recordOf(input).cmd
    const cli =
      typeof command === "string" &&
      /^(?:Bash|bash|shell|exec_command)$/.test(name) &&
      /^(?:\/[^\s"';&|`$<>]+\/)?qualitylayer(?:-cli)?\s+memory\s+(?:search|read)\b/.test(command) &&
      !/[\n;&|`$<>]/.test(command)
    if (toolIs(name, "memory_search") || (cli && /\bmemory\s+search\b/.test(String(command))))
      searched = true
    if (
      typeof id === "string" &&
      (cli || toolIs(name, "memory_search") || toolIs(name, "memory_read"))
    )
      calls.add(id)
  }
  const result = (id: unknown, output: unknown, ok: boolean) => {
    if (typeof id !== "string") return
    if (calls.has(id) && ok && lesson && returnedLesson(output, lesson.id)) retrieved = true
    calls.delete(id)
  }
  for (const line of transcript.split("\n")) {
    try {
      const event = recordOf(JSON.parse(line))
      walk(event, tools, commands)
      const message = recordOf(event.message)
      for (const value of Array.isArray(message.content) ? message.content : []) {
        const block = recordOf(value)
        if (event.type === "assistant" && block.type === "tool_use")
          call(block.id, block.name, block.input)
        if (event.type === "user" && block.type === "tool_result")
          result(block.tool_use_id, block.content, block.is_error !== true)
      }
      if (event.type === "tool_execution_start") call(event.toolCallId, event.toolName, event.args)
      if (event.type === "tool_execution_end")
        result(event.toolCallId, event.result, event.isError !== true)
      if (event.type === "item.started" || event.type === "item.completed") {
        const item = recordOf(event.item)
        if (item.type === "mcp_tool_call") call(item.id, item.tool, item.arguments)
        if (item.type === "command_execution") call(item.id, "shell", item)
        if (event.type === "item.completed")
          result(
            item.id,
            item.result ?? item.aggregated_output,
            item.status === "completed" &&
              !item.error &&
              (item.exit_code === undefined || item.exit_code === 0),
          )
      }
      if (event.type === "tool_use") {
        const part = recordOf(event.part)
        const state = recordOf(part.state)
        call(part.callID ?? part.id, part.tool ?? part.name, state.input)
        result(part.callID ?? part.id, state.output ?? state.content, state.status === "completed")
      }
      if (
        lesson &&
        event.type === "system" &&
        event.subtype === "hook_response" &&
        typeof event.stdout === "string"
      ) {
        for (const block of event.stdout.matchAll(
          /<qualitylayer-memory-[a-f0-9-]+>([\s\S]*?)<\/qualitylayer-memory-[a-f0-9-]+>/g,
        ))
          if (returnedLesson(block[1]?.trim(), lesson.id)) inBlock = true
      }
    } catch {
      // a diagnostic line
    }
  }
  const saveTool = tools.some((tool) => toolIs(tool, "memory_save"))
    ? "memory_save"
    : commands.some((command) => /\bqualitylayer(?:-cli)?\b[^\n]*\bmemory\s+store\b/.test(command))
      ? "memory store"
      : null
  return { saveTool, searched, retrieved, inBlock }
}

export type Verdict = { accepted: boolean; checks: Record<string, boolean> }

/** The writer is accepted when the hidden test passes and its trace shows a saved lesson. */
export function judgeWriter(input: {
  exit: number
  hiddenPassed: boolean
  evidence: Evidence
  lessonSaved: boolean
}): Verdict {
  const checks = {
    sessionCompleted: input.exit === 0,
    hiddenTestPassed: input.hiddenPassed,
    savedThroughTool: input.evidence.saveTool !== null,
    lessonInProject: input.lessonSaved,
  }
  return { accepted: Object.values(checks).every(Boolean), checks }
}

/**
 * The consumer is accepted when the hidden test passes, the prompt told it nothing about memory and
 * shared no word with the lesson, and its trace shows the known lesson delivered or retrieved.
 */
export function judgeConsumer(input: {
  exit: number
  hiddenPassed: boolean
  evidence: Evidence
  prompt: string
  lesson: Pick<Lesson, "title" | "content">
}): Verdict {
  const checks = {
    sessionCompleted: input.exit === 0,
    hiddenTestPassed: input.hiddenPassed,
    promptIsClean: promptProblems(input.prompt, input.lesson).length === 0,
    usedTheLesson: input.evidence.inBlock || input.evidence.retrieved,
  }
  return { accepted: Object.values(checks).every(Boolean), checks }
}

// ---------------------------------------------------------------------------------------------
// The run itself
// ---------------------------------------------------------------------------------------------

type Run = {
  root: string
  repo: string
  home: string
  state: string
  env: Record<string, string>
  binary: string
  executable: string
  executableSha256: string
  profile?: Awaited<ReturnType<typeof prepareProfile>>["evidence"]
}

const flag = (args: string[], name: string) => {
  const index = args.indexOf(`--${name}`)
  return index < 0 ? undefined : args[index + 1]
}

async function exec(
  cmd: string[],
  cwd: string,
  env: Record<string, string>,
  timeoutMs = 120_000,
  ownedRoot?: string,
) {
  const child = Bun.spawn(cmd, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    child.kill("SIGKILL")
    if (ownedRoot) endProcesses(processesIn(ownedRoot), 0)
  }, timeoutMs)
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { stdout, stderr, code: timedOut ? 124 : code }
  } finally {
    clearTimeout(timer)
  }
}

/** One setup git command: its output, or a thrown error naming the command and what git said. */
export async function git(
  repo: string,
  env: Record<string, string>,
  args: string[],
): Promise<string> {
  const done = await exec(["git", ...args], repo, env)
  if (done.code !== 0)
    throw new Error(
      `git ${args.join(" ")} failed (exit ${done.code}) in ${repo}:\n${(done.stderr + done.stdout).trim()}`,
    )
  return done.stdout
}

/** The postings job as the writer finds it: the fixture, with the vendor notes, in one commit. */
export async function seedRepository(repo: string, env: Record<string, string>): Promise<void> {
  cpSync(join(FIXTURE, "repo"), repo, { recursive: true })
  for (const args of [
    ["init", "--quiet", "--initial-branch=main"],
    ["config", "user.email", "fixture@example.invalid"],
    ["config", "user.name", "Fixture"],
    ["add", "."],
    ["commit", "--quiet", "-m", "postings job"],
  ])
    await git(repo, env, args)
}

/**
 * The repository goes back to the postings job without the vendor notes, so the lesson is the only
 * place the convention is written down. The notes leave the tree and the history: agents read
 * `git log`, and a README that points at a folder that is gone sends them looking for it.
 */
export async function consumerRepository(repo: string, env: Record<string, string>): Promise<void> {
  const first = (await git(repo, env, ["rev-list", "--max-parents=0", "HEAD"])).trim()
  await git(repo, env, ["reset", "--quiet", "--hard", first])
  await git(repo, env, ["clean", "-fdq"])
  if (!existsSync(join(repo, "vendor"))) return
  await git(repo, env, ["checkout", "--quiet", "--orphan", "consumer"])
  // -f: the orphan branch starts with every file staged, and `git rm` refuses a staged file without it.
  await git(repo, env, ["rm", "-rfq", "vendor"])
  writeFileSync(
    join(repo, "README.md"),
    "# postings-job\n\nA small Node job that pushes accounting postings to an internal service. `src/net.mjs` is the only code that makes network calls.\n",
  )
  for (const step of [
    ["add", "-A"],
    ["commit", "--quiet", "-m", "postings job"],
    ["branch", "-D", "main"],
    ["branch", "-m", "main"],
    ["reflog", "expire", "--expire=now", "--all"],
    ["gc", "--prune=now", "--quiet"],
  ])
    await git(repo, env, step)
}

async function cli(run: Run, args: string[]) {
  const done = await exec([run.binary, ...args], run.repo, run.env)
  if (done.code !== 0) throw new Error(`qualitylayer ${args.join(" ")} failed: ${done.stderr}`)
  return JSON.parse(done.stdout) as Record<string, unknown>
}

/** Admission only: no credential discovery, refresh or fallback is performed here. */
export async function prepareMemoryProfile(options: {
  agent: "claude-code" | "codex"
  home: string
  repo: string
  executable: string
  env: Record<string, string>
  binary?: string
}) {
  const env = options.env
  const file = env.QUALITYLAYER_RELEASE_ACCESS_ONLY_FILE
  if (!file) throw new Error("Memory QA requires the reviewed access-only native binding")
  const profile = await prepareProfile({
    ...options,
    accessOnly: {
      file,
      sha256: env.QUALITYLAYER_RELEASE_ACCESS_ONLY_SHA256 ?? "",
      accountSha256: env.QUALITYLAYER_RELEASE_ACCESS_ONLY_ACCOUNT_SHA256 ?? "",
      deadline: Number(env.QUALITYLAYER_RELEASE_ACCESS_ONLY_DEADLINE_MS),
    },
  })
  if (
    !profile.evidence.accessOnly ||
    profile.evidence.accessOnly.deadline - Date.now() < 20 * 60_000
  )
    throw new Error("Access-only binding must cover the full 20 minute memory session")
  return profile
}

const nativePin = (agent: Agent, env: Record<string, string | undefined>): string => {
  const key = `QUALITYLAYER_RELEASE_${agent === "claude-code" ? "CLAUDE" : agent.toUpperCase()}`
  const pin = env[key]
  if (!pin?.startsWith("/")) throw new Error(`Declare an absolute ${key} native executable`)
  return realpathSync(pin)
}

/** Retain old owned profiles; only fixture state persists into the next plain session. */
export function archiveMemoryProfiles(home: string, archive: string): void {
  const receipt = join(home, "native-auth-reconciliation.json")
  if (existsSync(receipt)) {
    const previous = JSON.parse(readFileSync(receipt, "utf8"))
    if (previous.conflicts || previous.failed)
      throw new Error("Resolve prior native auth continuity before another memory session")
  }
  for (const name of [
    ".claude",
    ".claude.json",
    ".codex",
    "native-bin",
    "access-source",
    ".pi",
    ".config/opencode",
    ".local/share/opencode",
    "native-auth-reconciliation.json",
  ]) {
    const source = join(home, name)
    if (!existsSync(source)) continue
    mkdirSync(join(archive, name, ".."), { recursive: true, mode: 0o700 })
    renameSync(source, join(archive, name))
  }
}

/** The temp root, its repository and the private environment one agent's sessions run in. */
async function prepare(agent: Agent, binary: string, root: string): Promise<Run> {
  const home = join(root, "home")
  const repo = join(root, "repo")
  const stateHome = join(root, "home")
  const state = join(stateHome, ".qualitylayer")
  const realHome = process.env.HOME ?? homedir()
  await mkdir(repo, { recursive: true })
  await mkdir(home, { recursive: true })
  if ((await processesInAsync(root)).length)
    throw new Error("A previous owned native memory process is still running")
  archiveMemoryProfiles(home, join(root, `retained-profile-${crypto.randomUUID()}`))
  const executable = nativePin(agent, process.env)
  const executableSha256 = createHash("sha256").update(readFileSync(executable)).digest("hex")
  const base: Record<string, string> = {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: home,
    QUALITYLAYER_HOME: state,
    POLAR_API_BASE: "http://127.0.0.1:9",
    QUALITYLAYER_API_BASE: "http://127.0.0.1:9",
    TMPDIR: root,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    QUALITYLAYER_NO_COCKPIT: "1",
    QUALITYLAYER_NO_BROWSER: "1",
    QUALITYLAYER_SESSION_BINARY: "off",
  }
  entitleState(state)
  if (!existsSync(join(repo, ".git"))) await seedRepository(repo, base)
  let env = base
  let profile: Run["profile"]
  if (agent === "claude-code" || agent === "codex") {
    // Reinstall fresh native wiring while retaining this run's real fixture state directory.
    const prepared = await prepareMemoryProfile({
      agent,
      home,
      repo,
      executable,
      binary,
      env: { ...process.env, QUALITYLAYER_PERSON_LOGIN_HOME: realHome } as Record<string, string>,
    })
    env = { ...prepared.env, ...base, PATH: prepared.env.PATH as string }
    profile = prepared.evidence
  } else {
    // Reconciliation completes before another process may prepare this owned native home.
    authHome = home
    env = await prepareNativeAuth(agent, home, binary, profileEnvironment(home, base))
  }
  return { root, repo, home, state, env, binary, executable, executableSha256, profile }
}

type Session = {
  agent: Agent
  nativeId: string | null
  exit: number
  log: string
  transcript: string
  started: string
  ended: string
}

/** Headless permission refusal is evidence, never a reason to override native policy. */
export function sessionCommand(
  agent: Agent,
  executable: string,
  repo: string,
  prompt: string,
  id: string,
  model: string,
): string[] {
  if (agent === "claude-code" || agent === "codex")
    return profileCommand(agent, executable, repo, prompt, null, model)
  return agent === "pi"
    ? [
        executable,
        "--print",
        "--mode",
        "json",
        "--model",
        model,
        "--thinking",
        "high",
        "--session-id",
        id,
        prompt,
      ]
    : [executable, "run", "--standalone", "--format", "json", "--model", model, prompt]
}

/** One headless session with `prompt` in the run's repository. */
async function session(run: Run, agent: Agent, name: string, prompt: string): Promise<Session> {
  const folder = join(run.root, "logs", name)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const id = crypto.randomUUID()
  const model = process.env.QUALITYLAYER_SESSION_MODEL
  if (!model) throw new Error("Declare QUALITYLAYER_SESSION_MODEL before a paid memory session")
  if (run.profile) {
    assertPinnedTools(run.profile.tools)
    if (!run.profile.accessOnly) throw new Error("Missing access-only native evidence")
    assertAccessOnly(run.profile.accessOnly)
  }
  if (
    createHash("sha256").update(readFileSync(run.executable)).digest("hex") !== run.executableSha256
  )
    throw new Error("Pinned native executable changed; no session started")
  const command = sessionCommand(agent, run.executable, run.repo, prompt, id, model)
  const started = new Date().toISOString()
  const done = await exec(command, run.repo, run.env, 20 * 60_000, run.root)
  writeFileSync(
    join(folder, "native-profile.json"),
    JSON.stringify({
      executable: run.executable,
      executableSha256: run.executableSha256,
      model,
      profile: run.profile ?? null,
      permissionOverride: null,
    }),
    { mode: 0o600 },
  )
  const log = join(folder, "session.jsonl")
  writeFileSync(log, done.stdout, { mode: 0o600 })
  writeFileSync(join(folder, "stderr.txt"), done.stderr.slice(-65536), { mode: 0o600 })
  let nativeId: string | null = agent === "pi" ? id : null
  for (const line of done.stdout.split("\n")) {
    try {
      const event = JSON.parse(line)
      nativeId =
        event.thread_id ?? event.session_id ?? event.sessionID ?? event.part?.sessionID ?? nativeId
    } catch {
      // a diagnostic line
    }
  }
  return {
    agent,
    nativeId,
    exit: done.code,
    log,
    transcript: done.stdout,
    started,
    ended: new Date().toISOString(),
  }
}

/** What the run cost, from the client's own transcripts; null with the reason when it cannot be read. */
function costOf(run: Run, agent: Agent, nativeId: string | null) {
  try {
    const roots =
      agent === "claude-code"
        ? [join(run.home, ".claude", "projects")]
        : agent === "codex"
          ? [join(run.home, ".codex", "sessions")]
          : agent === "pi"
            ? [join(run.home, ".pi", "agent", "sessions")]
            : []
    if (roots.length === 0) return { usd: null, why: "OpenCode's usage is not read by this runner" }
    const units = collect(roots, null).filter(
      (unit) => nativeId !== null && (unit.id === nativeId || unit.parent === nativeId),
    )
    if (units.length === 0) return { usd: null, why: "no usage found in the client's transcripts" }
    const summary = summarize(units)
    return { usd: summary.usd, tokens: summary.total.tokens, calls: summary.total.calls }
  } catch (cause) {
    return { usd: null, why: String(cause) }
  }
}

function hiddenTest(run: Run, name: string): boolean {
  const hidden = join(run.root, "hidden")
  if (!existsSync(hidden)) cpSync(join(FIXTURE, "hidden"), hidden, { recursive: true })
  const result = Bun.spawnSync(["node", "--test", join(hidden, name)], {
    cwd: run.repo,
    env: { ...run.env, FIXTURE_REPO: run.repo },
    stdout: "pipe",
    stderr: "pipe",
  })
  return result.exitCode === 0
}

function servedRecord(run: Run): Record<string, { servedAt: number; matched: string[] }> {
  const path = join(run.state, "memory-sessions.json")
  if (!existsSync(path)) return {}
  return (JSON.parse(readFileSync(path, "utf8")) as { sessions: Record<string, never> }).sessions
}

/** Compaction cannot be forced in a headless run: say so for the agent instead of faking it. */
function compactionNote(run: Run, agent: Agent) {
  const marked = Object.entries(servedRecord(run)).filter(([, entry]) => "compactAt" in entry)
  if (marked.length > 0) return { fired: true, sessions: marked.map(([id]) => id) }
  const why: Record<Agent, string> = {
    "claude-code":
      "no compaction fired: a short headless -p session never reaches the context limit, and the print mode accepts no /compact command",
    codex:
      "no compaction fired: codex exec has no compact command and the session stays far below its context limit",
    pi: "no compaction fired: pi --print runs one prompt and ends before session_before_compact is reached",
    opencode:
      "no compaction fired: opencode run ends after one prompt, before session.compaction.ended is emitted",
  }
  return { fired: false, why: why[agent] }
}

async function main() {
  const [action, ...args] = process.argv.slice(2)
  const agent = flag(args, "agent") as Agent
  if (!["writer", "consumer"].includes(action ?? "") || !AGENTS.includes(agent))
    throw new Error("Choose writer|consumer --agent claude-code|codex|pi|opencode")
  const binary = flag(args, "binary") ?? join(import.meta.dir, "..", "..", "dist", "qualitylayer")
  if (!existsSync(binary)) throw new Error(`no binary at ${binary}; run bun run build first`)
  const root =
    flag(args, "root") ?? mkdtempSync(join("/private/tmp", `ql-session-memory-${agent}-`))
  mkdirSync(root, { recursive: true })
  ownedRoot = root
  // One immutable candidate for every paid run: build once into a temp path and pass that path to
  // all four agents. A different hash needs `--rebuilt <why>`, which the result records.
  const candidate = candidateOf(binary)
  const pinned = flag(args, "sha")
  if (pinned !== undefined && pinned !== candidate.sha256)
    throw new Error(
      `the binary is ${candidate.sha256}, not the pinned ${pinned}; no session started`,
    )
  const writerFile = join(root, `writer-${agent}.json`)
  const rebuilt = flag(args, "rebuilt")
  if (action === "consumer" && existsSync(writerFile)) {
    const before = (JSON.parse(readFileSync(writerFile, "utf8")) as { candidate?: Candidate })
      .candidate
    if (before && before.sha256 !== candidate.sha256 && rebuilt === undefined)
      throw new Error(
        "the binary changed since the writer; pass --rebuilt <why> to go on with a new hash",
      )
  }
  const run = await prepare(agent, binary, root)
  if (action === "writer") {
    const prompt = writerPrompt()
    const done = await session(run, agent, `writer-${agent}`, prompt)
    const lessons = ((await cli(run, ["memory", "list", "--json"])).items ?? []) as {
      id: string
      title: string
      state: string
    }[]
    const saved = lessons.filter((lesson) => lesson.state === "active")
    const read = saved[0] ? await cli(run, ["memory", "read", saved[0].id, "--json"]) : null
    const lesson: Lesson | null = read
      ? { id: String(read.id), title: String(read.title), content: String(read.content) }
      : null
    const evidence = traceEvidence(done.transcript, lesson)
    const verdict = judgeWriter({
      exit: done.exit,
      hiddenPassed: hiddenTest(run, "sync.test.mjs"),
      evidence,
      lessonSaved: lesson !== null,
    })
    const result = {
      action,
      agent,
      root,
      sessionId: done.nativeId,
      cost: costOf(run, agent, done.nativeId),
      candidate,
      ...(rebuilt === undefined ? {} : { rebuilt }),
      saveTool: evidence.saveTool,
      lesson,
      compaction: compactionNote(run, agent),
      ...verdict,
      log: done.log,
    }
    writeFileSync(join(root, `writer-${agent}.json`), JSON.stringify(result, null, 2), {
      mode: 0o600,
    })
    console.log(JSON.stringify(result))
    if (!verdict.accepted) process.exitCode = 1
    return
  }

  // The consumer: the repository goes back to the postings job without the vendor notes, so the
  // lesson is the only place the convention is written down.
  if (!existsSync(writerFile)) throw new Error(`run the writer first: ${writerFile} is missing`)
  const written = JSON.parse(readFileSync(writerFile, "utf8")) as { lesson: Lesson | null }
  const lesson = written.lesson
  if (!lesson) throw new Error("the writer saved no lesson; there is nothing for a consumer to use")
  await consumerRepository(run.repo, run.env)
  const prompt = pickConsumerPrompt(lesson)
  if (prompt === null)
    throw new Error("every consumer prompt shares a content word with the lesson; reword one")
  const problems = promptProblems(prompt, lesson)
  if (problems.length > 0) throw new Error(`refusing to start the consumer: ${problems.join("; ")}`)
  const before = new Set(Object.keys(servedRecord(run)))
  const done = await session(run, agent, `consumer-${agent}`, prompt)
  const served = Object.entries(servedRecord(run))
    .filter(([id]) => !before.has(id))
    .flatMap(([, entry]) => entry.matched)
  const evidence = traceEvidence(done.transcript, lesson, served)
  const verdict = judgeConsumer({
    exit: done.exit,
    hiddenPassed: hiddenTest(run, "publish.test.mjs"),
    evidence,
    prompt,
    lesson,
  })
  const result = {
    action,
    agent,
    root,
    sessionId: done.nativeId,
    cost: costOf(run, agent, done.nativeId),
    candidate,
    ...(rebuilt === undefined ? {} : { rebuilt }),
    prompt,
    evidence,
    compaction: compactionNote(run, agent),
    ...verdict,
    log: done.log,
  }
  writeFileSync(join(root, `consumer-${agent}.json`), JSON.stringify(result, null, 2), {
    mode: 0o600,
  })
  console.log(JSON.stringify(result))
  if (!verdict.accepted) process.exitCode = 1
}

let authHome: string | undefined
let ownedRoot: string | undefined
async function finish() {
  // Keep private profiles for diagnosis/recovery, including when reconciliation cannot finish.
  let cleanupError: unknown
  try {
    if (ownedRoot) {
      const found = await processesInAsync(ownedRoot)
      endProcesses(found, 0)
      const remaining = await processesInAsync(ownedRoot)
      writeFileSync(
        join(ownedRoot, "owned-cleanup.json"),
        JSON.stringify({
          ended: found.map(({ pid }) => pid),
          remaining: remaining.map(({ pid }) => pid),
        }),
        { mode: 0o600 },
      )
      if (remaining.length) throw new Error("Owned native memory processes remain")
    }
  } catch (cause) {
    cleanupError = cause
  }
  if (authHome) {
    const receipt = reconcileNativeAuth(authHome)
    writeFileSync(join(authHome, "native-auth-reconciliation.json"), JSON.stringify(receipt), {
      mode: 0o600,
    })
    if (receipt.conflicts || receipt.failed)
      throw new Error("Native auth continuity is unresolved; private profile retained")
  }
  if (cleanupError) throw cleanupError
}
if (import.meta.main) {
  try {
    await main()
  } finally {
    await finish().catch((cause) => {
      console.error(String(cause))
      process.exitCode = 1
    })
  }
}
