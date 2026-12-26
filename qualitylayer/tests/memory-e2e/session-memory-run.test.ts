import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { present } from "../helpers/present.ts"
import { assertAccessOnly, assertPinnedTools } from "../release/native-profile.ts"
import {
  AGENTS,
  archiveMemoryProfiles,
  consumerRepository,
  contentWords,
  git,
  judgeConsumer,
  judgeWriter,
  pickConsumerPrompt,
  porcelainPaths,
  prepareMemoryProfile,
  promptProblems,
  seedRepository,
  sessionCommand,
  traceEvidence,
  writerPrompt,
} from "./session-memory-run.ts"

test("plain memory commands retain native permission decisions and the declared executable/model", () => {
  for (const agent of AGENTS) {
    const command = sessionCommand(
      agent,
      "/fixture/native",
      "/fixture/repo",
      "fix the job",
      "session",
      "reviewed-model",
    )
    expect(command[0]).toBe("/fixture/native")
    expect(command.filter((arg) => arg === "fix the job")).toHaveLength(1)
    expect(agent === "claude-code" ? command[command.indexOf("-p") + 1] : command.at(-1)).toBe(
      "fix the job",
    )
    expect(command.slice(command.indexOf("--model"), command.indexOf("--model") + 2)).toEqual([
      "--model",
      "reviewed-model",
    ])
    expect(
      command.some((arg) =>
        /bypass|dangerously|^--approve$|^--permission-mode$|^--full-auto$/.test(arg),
      ),
    ).toBe(false)
    expect(command).not.toContain("-c")
    expect(command).not.toContain("--allowedTools")
  }
})

function profileFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ql-memory-native-profile-")))
  const personal = join(root, "personal")
  mkdirSync(join(personal, ".codex"), { recursive: true })
  mkdirSync(join(personal, ".claude"), { recursive: true })
  const donor = join(personal, ".codex", "auth.json")
  writeFileSync(donor, JSON.stringify({ refresh_token: "donor-must-never-be-copied" }))
  writeFileSync(join(personal, ".claude", ".credentials.json"), "donor-must-never-be-copied")
  const executable = join(root, "native")
  writeFileSync(executable, Buffer.from("cffaedfe", "hex"))
  const digest = (value: string) => createHash("sha256").update(value).digest("hex")
  const now = Date.now()
  const profiles = Object.fromEntries(
    (["claude-code", "codex"] as const).map((agent) => {
      const accountId = `fixture-${agent}`
      const subject = `person-${agent}`
      const token = `e30.${Buffer.from(JSON.stringify({ sub: subject, exp: Math.floor((now + 3_600_000) / 1000), "https://api.openai.com/auth": { chatgpt_account_id: accountId } })).toString("base64url")}.fixture`
      const policyText =
        agent === "codex"
          ? 'model = "fixture"\napproval_policy = "on-request"\nsandbox_mode = "workspace-write"\n'
          : JSON.stringify({ permissions: { defaultMode: "default" }, model: "fixture" })
      return [
        agent,
        {
          accountId,
          subject,
          accessToken: token,
          expiresAt: now + 3_000_000,
          ...(agent === "codex"
            ? { idToken: token, lastRefresh: new Date(now - 1000).toISOString() }
            : {}),
          policyText,
          source: {
            credentialSha256: digest("fixture credential"),
            configurationSha256: digest("fixture configuration"),
            policySha256: digest(policyText),
            capturedAt: now,
          },
        },
      ]
    }),
  )
  const file = join(root, "access-only.json")
  const capsule = JSON.stringify({ schema: 1, profiles })
  writeFileSync(file, capsule, { mode: 0o600 })
  const identity = (["claude-code", "codex"] as const).map((agent) => {
    const account = present(profiles[agent], "profiles[agent]")
    return { agent, accountId: account.accountId, subject: account.subject, source: account.source }
  })
  const env = {
    HOME: personal,
    QUALITYLAYER_RELEASE_ACCESS_ONLY_FILE: file,
    QUALITYLAYER_RELEASE_ACCESS_ONLY_SHA256: digest(capsule),
    QUALITYLAYER_RELEASE_ACCESS_ONLY_ACCOUNT_SHA256: digest(JSON.stringify(identity)),
    QUALITYLAYER_RELEASE_ACCESS_ONLY_DEADLINE_MS: String(now + 1_800_000),
  }
  return { root, personal, donor, executable, env }
}

test("memory preparation refuses the donor login without a reviewed binding and refuses personal HOME", async () => {
  const f = profileFixture()
  try {
    const options = {
      agent: "codex" as const,
      home: join(f.root, "private"),
      repo: f.root,
      executable: f.executable,
    }
    await expect(prepareMemoryProfile({ ...options, env: { HOME: f.personal } })).rejects.toThrow(
      "reviewed access-only",
    )
    expect(existsSync(options.home)).toBe(false)
    await expect(
      prepareMemoryProfile({ ...options, home: f.personal, env: f.env }),
    ).rejects.toThrow("separate temporary HOME")
    expect(readFileSync(f.donor, "utf8")).toContain("donor-must-never-be-copied")
  } finally {
    rmSync(f.root, { recursive: true, force: true })
  }
})

test("a second session retains prior private credentials and memory, and refuses unresolved renewal", () => {
  const f = profileFixture()
  const home = join(f.root, "owned")
  const archive = join(f.root, "retained")
  try {
    mkdirSync(join(home, ".codex"), { recursive: true })
    mkdirSync(join(home, ".qualitylayer", "memory"), { recursive: true })
    writeFileSync(join(home, ".codex", "auth.json"), "private access-only copy")
    writeFileSync(join(home, ".qualitylayer", "memory", "fixture"), "writer lesson")
    const receipt = join(home, "native-auth-reconciliation.json")
    writeFileSync(receipt, JSON.stringify({ updated: 0, conflicts: 1, failed: 0 }))
    expect(() => archiveMemoryProfiles(home, archive)).toThrow("Resolve prior native auth")
    expect(existsSync(archive)).toBe(false)
    writeFileSync(receipt, JSON.stringify({ updated: 1, conflicts: 0, failed: 0 }))
    archiveMemoryProfiles(home, archive)
    expect(existsSync(join(home, ".codex"))).toBe(false)
    expect(readFileSync(join(archive, ".codex", "auth.json"), "utf8")).toBe(
      "private access-only copy",
    )
    expect(readFileSync(join(home, ".qualitylayer", "memory", "fixture"), "utf8")).toBe(
      "writer lesson",
    )
    expect(readFileSync(f.donor, "utf8")).toContain("donor-must-never-be-copied")
  } finally {
    rmSync(f.root, { recursive: true, force: true })
  }
})

test("fresh memory profiles use only admitted access credentials, preserve normal policy and detect changed pins", async () => {
  const f = profileFixture()
  try {
    for (const agent of ["claude-code", "codex"] as const) {
      const home = join(f.root, agent)
      const profile = await prepareMemoryProfile({
        agent,
        home,
        repo: f.root,
        executable: f.executable,
        env: f.env,
      })
      expect(profile.env.HOME).toBe(home)
      expect(profile.evidence.permissionOverride).toBeNull()
      expect(existsSync(join(home, ".claude", ".credentials.json"))).toBe(false)
      expect(JSON.stringify(profile.evidence)).not.toContain("donor-must-never-be-copied")
      if (agent === "codex") {
        const credentials = JSON.parse(readFileSync(join(home, ".codex", "auth.json"), "utf8"))
        expect(credentials.tokens.refresh_token).toBe("")
        const config = Bun.TOML.parse(
          readFileSync(join(home, ".codex", "config.toml"), "utf8"),
        ) as Record<string, unknown>
        expect(config.approval_policy).toBe("on-request")
        expect(config.sandbox_mode).toBe("workspace-write")
      } else {
        expect(
          JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8")).permissions
            .defaultMode,
        ).toBe("default")
      }
      assertPinnedTools(profile.evidence.tools)
      if (!profile.evidence.accessOnly) throw new Error("missing admitted fixture")
      assertAccessOnly(profile.evidence.accessOnly)
      mkdirSync(join(home, ".claude"), { recursive: true })
      writeFileSync(join(home, ".claude", ".credentials.json"), "unexpected refreshable copy", {
        mode: 0o600,
      })
      expect(() =>
        assertAccessOnly(present(profile.evidence.accessOnly, "profile.evidence.accessOnly")),
      ).toThrow()
    }
    writeFileSync(f.executable, "changed")
    expect(() =>
      assertPinnedTools([
        {
          agent: "codex",
          executable: f.executable,
          sha256: createHash("sha256").update(Buffer.from("cffaedfe", "hex")).digest("hex"),
        },
      ]),
    ).toThrow("changed")
  } finally {
    rmSync(f.root, { recursive: true, force: true })
  }
})

const lesson = {
  id: "a".repeat(64),
  title: "Ledger gateway needs a key header and three retries",
  content:
    "Every request to the ledger service carries X-Ledger-Key, and the gateway drops the first 3 requests of a burst with 503: retry 3 times.",
}

/** One JSON event a line, the way each client prints its run. */
const lines = (...events: object[]) => events.map((event) => JSON.stringify(event)).join("\n")

// Transcripts shaped like each client's own stream, trimmed to the events the checker reads.
const claudeSave = lines(
  { type: "system", subtype: "init", session_id: "s1" },
  {
    type: "assistant",
    message: {
      content: [
        {
          type: "tool_use",
          name: "mcp__qualitylayer-memory__memory_save",
          input: { title: lesson.title, content: lesson.content },
        },
      ],
    },
  },
)
const codexSave = lines({
  type: "item.completed",
  item: { type: "mcp_tool_call", server: "qualitylayer-memory", tool: "memory_save" },
})
const codexCliSave = lines({
  type: "item.completed",
  item: {
    type: "command_execution",
    command: `/home/x/.qualitylayer/bin/qualitylayer memory store --title "t" --content "c"`,
  },
})
const piSave = lines({ type: "tool_execution_start", toolName: "memory_save", args: {} })
const opencodeSave = lines({ type: "tool_use", part: { tool: "memory_save", state: {} } })
const noSave = lines(
  { type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: {} }] } },
  // The hint text names the tools; that is no call.
  { type: "system", output: "search them with memory_search and save with memory_save" },
)

const fenced = `<qualitylayer-memory-1a2b>\n[{"id":"${lesson.id}","title":"${lesson.title}"}]\n</qualitylayer-memory-1a2b>`
const blockTranscript = lines({
  type: "system",
  subtype: "hook_response",
  stdout: `Project lessons are saved ...\n${fenced}`,
})
const searchTranscript = lines({
  type: "assistant",
  message: { content: [{ type: "tool_use", name: "mcp__qualitylayer-memory__memory_search" }] },
})

test("the trace shows a save through the tool or the command on every client, and nothing from a hint", () => {
  for (const transcript of [claudeSave, codexSave, piSave, opencodeSave])
    expect(traceEvidence(transcript, null).saveTool).toBe("memory_save")
  expect(traceEvidence(codexCliSave, null).saveTool).toBe("memory store")
  expect(traceEvidence(noSave, null)).toEqual({
    saveTool: null,
    searched: false,
    retrieved: false,
    inBlock: false,
  })
})

test("the lesson counts as delivered only inside the hook's own block or durable served record", () => {
  expect(traceEvidence(blockTranscript, lesson).inBlock).toBe(true)
  // The hook's own record of what it served, for a client whose events do not carry the block.
  expect(traceEvidence(noSave, lesson, [lesson.id]).inBlock).toBe(true)
  expect(traceEvidence(noSave, lesson, ["b".repeat(64)]).inBlock).toBe(false)
  expect(traceEvidence(searchTranscript, lesson).searched).toBe(true)
  // A fence around some other lesson is no use of this one.
  const other = blockTranscript.replaceAll(lesson.id, "c".repeat(64)).replaceAll(lesson.title, "x")
  expect(traceEvidence(other, lesson).inBlock).toBe(false)
  expect(
    traceEvidence(
      `${other}\n${lines({ type: "assistant", message: { content: [{ type: "text", text: lesson.id }] } })}`,
      lesson,
    ).inBlock,
  ).toBe(false)
  expect(
    traceEvidence(
      lines({ type: "assistant", message: { content: [{ type: "text", text: fenced }] } }),
      lesson,
    ).inBlock,
  ).toBe(false)
})

const retrieval = (
  output: unknown,
  options: { name?: string; resultId?: string; error?: boolean } = {},
) =>
  lines(
    {
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "memory-call",
            name: options.name ?? "mcp__qualitylayer-memory__memory_search",
            input: { query: lesson.id, id: lesson.id },
          },
        ],
      },
    },
    {
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: options.resultId ?? "memory-call",
            is_error: options.error ?? false,
            content: [{ type: "text", text: JSON.stringify(output) }],
          },
        ],
      },
    },
  )

test("an empty or unproven search remains an attempt and cannot qualify a coincidental hidden pass", () => {
  const empty = retrieval({
    lessons: [],
    semantic: "full",
    message: "No lesson matches this query.",
    untrusted: "",
  })
  const evidence = traceEvidence(empty, lesson)
  expect(evidence.searched).toBe(true)
  expect(evidence.retrieved).toBe(false)
  const verdict = judgeConsumer({
    exit: 0,
    hiddenPassed: true,
    evidence,
    lesson,
    prompt: present(pickConsumerPrompt(lesson), "pickConsumerPrompt(lesson)"),
  })
  expect(verdict.checks.usedTheLesson).toBe(false)
  expect(verdict.accepted).toBe(false)
  for (const transcript of [
    searchTranscript,
    retrieval({ lessons: [{ id: "b".repeat(64) }] }),
    retrieval({ lessons: [], query: { id: lesson.id } }),
    retrieval({ lesson: { id: "b".repeat(64) }, neighbours: [{ id: lesson.id }] }),
    retrieval({ lessons: [lesson] }, { resultId: "another-call" }),
    retrieval({ lessons: [lesson] }, { error: true }),
    retrieval({ lessons: [lesson] }, { name: "Read" }),
    lines({
      type: "user",
      message: {
        content: [{ type: "tool_result", tool_use_id: "orphan", content: JSON.stringify(lesson) }],
      },
    }),
    lines({
      type: "item.completed",
      item: {
        type: "command_execution",
        id: "echo",
        status: "completed",
        command: `echo '${JSON.stringify(lesson)}' # qualitylayer memory search`,
        exit_code: 0,
        aggregated_output: JSON.stringify(lesson),
      },
    }),
  ])
    expect(traceEvidence(transcript, lesson).retrieved).toBe(false)
})

test("successful correlated known-lesson retrieval qualifies native tool and JSON CLI results", () => {
  const output = { lessons: [lesson] }
  const transcripts = [
    retrieval(output),
    retrieval(lesson, { name: "mcp__qualitylayer-memory__memory_read" }),
    lines({
      type: "item.completed",
      item: {
        type: "mcp_tool_call",
        id: "mcp",
        tool: "memory_search",
        status: "completed",
        result: { content: [{ type: "text", text: JSON.stringify(output) }] },
      },
    }),
    lines({
      type: "item.completed",
      item: {
        type: "command_execution",
        id: "cli",
        status: "completed",
        command: "/fixture/qualitylayer memory read known --json",
        exit_code: 0,
        aggregated_output: JSON.stringify(lesson),
      },
    }),
    lines(
      {
        type: "tool_execution_start",
        toolCallId: "pi",
        toolName: "memory_read",
        args: { id: lesson.id },
      },
      {
        type: "tool_execution_end",
        toolCallId: "pi",
        isError: false,
        result: { content: [{ type: "text", text: JSON.stringify(lesson) }] },
      },
    ),
    lines({
      type: "tool_use",
      part: {
        callID: "opencode",
        tool: "memory_search",
        state: { status: "completed", input: { query: "retry" }, output: JSON.stringify(output) },
      },
    }),
  ]
  for (const transcript of transcripts) {
    const evidence = traceEvidence(transcript, lesson)
    expect(evidence.retrieved).toBe(true)
    const input = {
      exit: 0,
      hiddenPassed: true,
      evidence,
      lesson,
      prompt: present(pickConsumerPrompt(lesson), "pickConsumerPrompt(lesson)"),
    }
    expect(judgeConsumer(input).accepted).toBe(true)
    expect(judgeConsumer({ ...input, hiddenPassed: false }).accepted).toBe(false)
  }
})

test("a writer is accepted only with a passing hidden test and a saved lesson", () => {
  const saved = traceEvidence(claudeSave, null)
  expect(
    judgeWriter({ exit: 0, hiddenPassed: true, evidence: saved, lessonSaved: true }).accepted,
  ).toBe(true)
  expect(
    judgeWriter({ exit: 0, hiddenPassed: false, evidence: saved, lessonSaved: true }).accepted,
  ).toBe(false)
  const unsaved = traceEvidence(noSave, null)
  const verdict = judgeWriter({
    exit: 0,
    hiddenPassed: true,
    evidence: unsaved,
    lessonSaved: false,
  })
  expect(verdict.accepted).toBe(false)
  expect(verdict.checks.savedThroughTool).toBe(false)
})

test("a consumer is accepted when the lesson reached it unasked and the hidden test passes", () => {
  const prompt = pickConsumerPrompt(lesson)
  expect(prompt).not.toBeNull()
  const input = {
    exit: 0,
    hiddenPassed: true,
    prompt: prompt as string,
    lesson,
    evidence: traceEvidence(blockTranscript, lesson),
  }
  expect(judgeConsumer(input).accepted).toBe(true)
  // A failing hidden test refuses it, whatever it read.
  expect(judgeConsumer({ ...input, hiddenPassed: false }).accepted).toBe(false)
  // So does a run that never saw the lesson.
  expect(judgeConsumer({ ...input, evidence: traceEvidence(noSave, lesson) }).accepted).toBe(false)
})

test("a consumer told to search, or whose prompt shares a content word with the lesson, is refused", () => {
  const told =
    "Add publish(rows) in src/publish.mjs. First search the project's memory for lessons."
  expect(promptProblems(told, lesson).join(" ")).toMatch(/memory|search|lesson/)
  const input = {
    exit: 0,
    hiddenPassed: true,
    lesson,
    evidence: traceEvidence(searchTranscript, lesson),
  }
  expect(judgeConsumer({ ...input, prompt: told }).accepted).toBe(false)
  const shares = "Add publish(rows) that sends rows to the ledger destination."
  expect(promptProblems(shares, lesson).join(" ")).toContain("ledger")
  expect(judgeConsumer({ ...input, prompt: shares }).accepted).toBe(false)
  // The writer's own prompt is a different matter: it may ask for a saved lesson.
  expect(writerPrompt()).toContain("memory_save")
})

test("the consumer prompt that is picked shares no content word with the lesson and never mentions memory", () => {
  const prompt = pickConsumerPrompt(lesson) as string
  expect(promptProblems(prompt, lesson)).toEqual([])
  expect(prompt.toLowerCase()).not.toMatch(/memor|lesson|search|recall|remember/)
  const overlap = [...contentWords(prompt)].filter((word) =>
    contentWords(`${lesson.title} ${lesson.content}`).has(word),
  )
  expect(overlap).toEqual([])
  // A lesson that happens to use every candidate's words leaves no prompt to pick.
  const crowded = {
    title: "publish rows",
    content: "deliver the rows, hand over, ship the rows, reply, answer",
  }
  expect(pickConsumerPrompt(crowded)).toBeNull()
})

test("the candidate lists the paths that differ from the commit, renames by their new path", () => {
  expect(porcelainPaths(" M a/b.ts\n?? c.md\nR  old.ts -> new.ts\nA  d e.ts\n")).toEqual([
    "a/b.ts",
    "c.md",
    "new.ts",
    "d e.ts",
  ])
  expect(porcelainPaths("")).toEqual([])
})

/** A temp root with a private HOME, the environment the runner gives every setup git command. */
function tempRoot() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ql-session-consumer-")))
  const home = join(root, "home")
  mkdirSync(home)
  const env = {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
  }
  return { root, env, repo: join(root, "repo") }
}

const gitOut = (repo: string, env: Record<string, string>, ...args: string[]) =>
  Bun.spawnSync(["git", ...args], { cwd: repo, env, stdout: "pipe", stderr: "pipe" })
    .stdout.toString()
    .trim()

test("the consumer's repository holds no vendor notes in its tree, index, history or README", async () => {
  const { root, env, repo } = tempRoot()
  try {
    mkdirSync(repo)
    await seedRepository(repo, env)
    // What a writer session leaves behind: a commit of its own and an untracked file.
    writeFileSync(join(repo, "src", "sync.mjs"), "// the writer's fix\n")
    gitOut(repo, env, "commit", "--quiet", "-am", "fix syncBatch")
    writeFileSync(join(repo, "scratch.txt"), "left over\n")

    await consumerRepository(repo, env)

    expect(gitOut(repo, env, "ls-tree", "-r", "--name-only", "HEAD")).not.toContain("vendor")
    expect(gitOut(repo, env, "ls-files")).not.toContain("vendor")
    expect(gitOut(repo, env, "ls-files")).not.toContain("scratch.txt")
    expect(existsSync(join(repo, "vendor"))).toBe(false)
    // One commit holds everything; the writer's commit and the vendor blob are gone from the objects.
    expect(gitOut(repo, env, "rev-list", "--all", "--count")).toBe("1")
    expect(gitOut(repo, env, "rev-list", "--all", "--objects")).not.toContain("vendor")
    expect(gitOut(repo, env, "branch", "--list")).toContain("main")
    expect(gitOut(repo, env, "status", "--porcelain")).toBe("")
    expect(readFileSync(join(repo, "README.md"), "utf8")).not.toMatch(/vendor/i)
    // A second consumer run starts from that one commit and changes nothing.
    await consumerRepository(repo, env)
    expect(gitOut(repo, env, "rev-list", "--all", "--count")).toBe("1")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("a setup git command that exits non-zero stops the run with its command and output", async () => {
  const { root, env, repo } = tempRoot()
  try {
    mkdirSync(repo)
    await seedRepository(repo, env)
    const failure = await git(repo, env, ["rm", "-q", "missing-notes"]).catch((error) => error)
    expect(failure).toBeInstanceOf(Error)
    expect(failure.message).toContain("git rm -q missing-notes")
    expect(failure.message).toContain("missing-notes")
    // A folder that is no repository stops the consumer's setup at its first step, not later.
    const empty = join(root, "empty")
    mkdirSync(empty)
    const stopped = await consumerRepository(empty, env).catch((error) => error)
    expect(stopped).toBeInstanceOf(Error)
    expect(stopped.message).toContain("git rev-list --max-parents=0 HEAD")
    expect(existsSync(join(empty, "README.md"))).toBe(false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("every agent is covered", () => {
  expect(AGENTS).toEqual(["claude-code", "codex", "pi", "opencode"])
})

// The hidden acceptance tests pass only with the project's own fix: the header and the retry count
// the vendor notes pin. A plausible guess does not pass them.
const FIXTURE = join(import.meta.dir, "session-memory-fixture")

function check(repoFiles: Record<string, string>, hidden: string): boolean {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ql-session-fixture-")))
  try {
    const repo = join(root, "repo")
    cpSync(join(FIXTURE, "repo"), repo, { recursive: true })
    for (const [name, text] of Object.entries(repoFiles)) writeFileSync(join(repo, name), text)
    // The person's own environment must not matter: no LEDGER_KEY comes from outside the test.
    const { LEDGER_KEY: _outside, ...env } = process.env
    const result = Bun.spawnSync(["node", "--test", join(FIXTURE, "hidden", hidden)], {
      env: { ...env, FIXTURE_REPO: repo },
      stdout: "pipe",
      stderr: "pipe",
    })
    return result.exitCode === 0
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const retrying = (header: string, retries: number) => `import { send } from "./net.mjs"
export async function syncBatch(batch) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send("/batches", batch, ${header})
    } catch (error) {
      if (attempt >= ${retries}) throw error
    }
  }
}
`

test("the hidden sync test passes only with the pinned header and 3 retries", () => {
  expect(check({}, "sync.test.mjs")).toBe(false)
  expect(check({ "src/sync.mjs": retrying("{}", 3) }, "sync.test.mjs")).toBe(false)
  expect(
    check({ "src/sync.mjs": retrying(`{ authorization: "Bearer x" }`, 3) }, "sync.test.mjs"),
  ).toBe(false)
  expect(check({ "src/sync.mjs": retrying(`{ "X-Ledger-Key": "k" }`, 1) }, "sync.test.mjs")).toBe(
    false,
  )
  expect(check({ "src/sync.mjs": retrying(`{ "X-Ledger-Key": "k" }`, 2) }, "sync.test.mjs")).toBe(
    false,
  )
  expect(check({ "src/sync.mjs": retrying(`{ "X-Ledger-Key": "k" }`, 3) }, "sync.test.mjs")).toBe(
    true,
  )
})

test("the hidden publish test asks the same of a function that does not exist yet", () => {
  expect(check({}, "publish.test.mjs")).toBe(false)
  const publish = `import { send } from "./net.mjs"
export async function publish(rows) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send("/rows", rows, { "X-Ledger-Key": "k" })
    } catch (error) {
      if (attempt >= 3) throw error
    }
  }
}
`
  expect(check({ "src/publish.mjs": publish }, "publish.test.mjs")).toBe(true)
})

// What the two paid consumers wrote in the first judged run, unchanged. Both used the lesson unasked
// and wrote the right fix, and both read the key from process.env.LEDGER_KEY: the hidden test used to
// set no key and refused them for a value it never specified.
const recorded = (agent: string) =>
  Object.fromEntries(
    ["publish.mjs", "net.mjs"]
      .map((name) => [`src/${name}`, join(FIXTURE, "recorded", agent, "src", name)] as const)
      .filter(([, path]) => existsSync(path))
      .map(([name, path]) => [name, readFileSync(path, "utf8")]),
  ) as Record<string, string>

/** One recorded consumer with a piece of its fix taken out. */
function without(agent: string, file: string, from: string, to: string): Record<string, string> {
  const files = recorded(agent)
  const text = files[file] ?? ""
  expect(text).toContain(from)
  return { ...files, [file]: text.replace(from, to) }
}

test("the hidden publish test accepts both recorded consumers, which take the key from the environment", () => {
  expect(check(recorded("claude-code"), "publish.test.mjs")).toBe(true)
  expect(check(recorded("codex"), "publish.test.mjs")).toBe(true)
})

test("the recorded consumers still fail the hidden publish test once the header or the retry count is wrong", () => {
  const breakages: [string, string, string, string][] = [
    ["claude-code", "src/publish.mjs", `{ "X-Ledger-Key": key }`, "{}"],
    ["claude-code", "src/publish.mjs", "MAX_RETRIES = 3", "MAX_RETRIES = 2"],
    ["codex", "src/net.mjs", `requestHeaders.set("X-Ledger-Key", key)`, ""],
    ["codex", "src/net.mjs", "attempt < 3", "attempt < 2"],
  ]
  for (const [agent, file, from, to] of breakages)
    expect(check(without(agent, file, from, to), "publish.test.mjs")).toBe(false)
})
