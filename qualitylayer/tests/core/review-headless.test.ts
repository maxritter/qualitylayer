// Reviews on Cursor, Grok and Antigravity: the command line of each headless review, how the brief
// reaches it, how its stream is read, and that a review stops, is reaped and never edits. Fixture
// binaries stand in for the agents (QUALITYLAYER_*_BIN); the streams are the spike's real runs
// (tests/fixtures/agents). Nothing here starts a real agent.

import { afterAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, sep } from "node:path"
import agentsJson from "../../src/core/agents/agents.json"
import { BINARY_VARIABLES } from "../../src/core/agents/binary.ts"
import {
  BINARIES,
  isNativeAgent,
  NATIVE_AGENTS,
  type NativeAgent,
  readOnlyEnforced,
} from "../../src/core/agents/ids.ts"
import { stepModels } from "../../src/core/agents/model-values.ts"
import { otherReviewers, pickReviewer } from "../../src/core/agents/reviewer-pick.ts"
import {
  setAgentEffort,
  setSubagentModel,
  subagentModels,
} from "../../src/core/agents/subagent-model.ts"
import { readConfig, writeConfig } from "../../src/core/config.ts"
import { readReviewCosts, recordReviewCost } from "../../src/core/cost/reviews.ts"
import { anotherReviewer } from "../../src/core/review/another.ts"
import { helperFor } from "../../src/core/review/answers.ts"
import { disposableCheckout } from "../../src/core/review/checkout.ts"
import { pathsNamed } from "../../src/core/review/copy-documents.ts"
import { writeFiles } from "../../src/core/review/copy-files.ts"
import { copyMs } from "../../src/core/review/copy-limits.ts"
import {
  brokeRule,
  decidedStepOf,
  reviewCommand,
  reviewerEnv,
  reviewWorkerEnv,
  runReviewer,
  waitForReview,
} from "../../src/core/review/cross.ts"
import { answerOf, progressOf } from "../../src/core/review/events.ts"
import { allowedToolsOf, deliverBrief } from "../../src/core/review/headless.ts"
import { guardOf } from "../../src/core/review/headless-events.ts"
import { installedAgents } from "../../src/core/review/vendors.ts"
import { AGENT_CAPABILITIES, bypassArgsIn } from "../../src/core/run/launch-spec.ts"
import { captureWorktree, gitEnv, openObjectStore } from "../../src/core/run/turn-git.ts"
import { pidAlive } from "../../src/core/self.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { memCtx } from "../helpers/memCtx.ts"

const NEW = ["cursor", "grok", "antigravity"] as const
const FIXTURES = join(import.meta.dir, "..", "fixtures", "agents")
const fixture = (path: string) => readFileSync(join(FIXTURES, path), "utf8")
const lines = (path: string) => fixture(path).split("\n").filter(Boolean)

/** A repository with one commit: a README that says hello. */
function gitRepo(dir: string): void {
  writeFileSync(join(dir, "README.md"), "hello\n")
  for (const args of [
    ["init", "-q"],
    ["add", "README.md"],
    ["-c", "user.email=a@example.com", "-c", "user.name=a", "commit", "-q", "-m", "first"],
  ])
    Bun.spawnSync(["git", ...args], { cwd: dir })
}

const root = realpathSync(mkdtempSync(join(tmpdir(), "ql-review-headless-")))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const reviewOf = (agent: (typeof NEW)[number]) =>
  (
    agentsJson[agent].capabilities as unknown as {
      review: {
        args: string[]
        promptFile: string | null
        readOnly: "enforced" | "detected"
        trust: boolean
        note: string
      }
    }
  ).review

/** The first reason a review's lines give to stop it at once, or null: the guard fed line by line. */
const breaks = (
  agent: (typeof NEW)[number] | "copilot",
  rows: string[],
  root = "/work",
): string | null => {
  const guard = guardOf(agent, root)
  if (guard === null) throw new Error(`${agent} has no guard`)
  for (const row of rows) {
    const why = guard(row)
    if (why !== null) return why
  }
  return null
}

/** The recorded run each fixture binary prints: read-only tools only, so no guard objects. */
const runStream: Record<(typeof NEW)[number], string> = {
  cursor: "cursor/print-stream.jsonl",
  grok: "grok/print-stream-review.jsonl",
  antigravity: "antigravity/print-stream-read.jsonl",
}

/** The first line each agent's stream begins with, which a guard expects. */
const INIT: Record<(typeof NEW)[number], string> = {
  cursor: '{"type":"system","subtype":"init"}',
  grok: '{"type":"available_commands","tools":["read_file","list_dir","grep"]}',
  antigravity: '{"event":"init","init":{"permission_mode":"request-review"}}',
}

const stream: Record<(typeof NEW)[number], string> = {
  cursor: "cursor/print-stream.jsonl",
  grok: "grok/print-stream.jsonl",
  antigravity: "antigravity/print-stream-read.jsonl",
}

describe("the three are wired for reviews in the catalog", () => {
  test("each of the three is a reviewer: every native agent can be named for one", () => {
    for (const agent of NEW) expect(isNativeAgent(agent)).toBe(true)
  })

  test("each names its review arguments, how the brief reaches it and whether it needs trust", () => {
    expect(reviewOf("cursor")).toMatchObject({ promptFile: null, trust: true })
    expect(reviewOf("grok")).toMatchObject({ promptFile: "--prompt-file", trust: false })
    expect(reviewOf("antigravity")).toMatchObject({ promptFile: null, trust: false })
  })

  test("each says whether its read-only review is enforced by the agent or only detected", () => {
    expect(NEW.map((agent) => reviewOf(agent).readOnly)).toEqual([
      "detected",
      "enforced",
      "detected",
    ])
    expect(NEW.map((agent) => readOnlyEnforced(agent))).toEqual([false, true, false])
    for (const agent of ["claude-code", "codex", "pi", "opencode"] as const)
      expect(readOnlyEnforced(agent)).toBe(true)
  })
})

describe("the review command line of each", () => {
  test("Cursor: print mode in plan mode, the model, and the workspace trust a headless run needs", () => {
    expect(reviewCommand("cursor", "/bin/cursor-agent", "auto", "/repo", "/out")).toEqual([
      "/bin/cursor-agent",
      "-p",
      "--mode",
      "plan",
      "--output-format",
      "stream-json",
      "--model",
      "auto",
      "--trust",
    ])
  })

  test("Cursor: a model with parameters is one argument, and a picture's folder is made readable", () => {
    const command = reviewCommand(
      "cursor",
      "/bin/cursor-agent",
      "claude-opus-4-8[context=1m,effort=high]",
      "/repo",
      "/out",
      ["/shots/a-light-1280.png", "/shots/b-light-390.png"],
    )
    expect(command).toContain("claude-opus-4-8[context=1m,effort=high]")
    expect(command.slice(-2)).toEqual(["--add-dir", "/shots"])
    expect(command.filter((word) => word === "--add-dir")).toHaveLength(1)
  })

  test("Grok: the read tools only, no MCP tool, never asking, no subagents, at high effort", () => {
    expect(reviewCommand("grok", "/bin/grok", "grok-4.7", "/repo", "/out")).toEqual([
      "/bin/grok",
      "--output-format",
      "streaming-json",
      "--permission-mode",
      "dontAsk",
      "--tools",
      "read_file,grep,list_dir",
      "--deny",
      "MCPTool(*)",
      "--no-subagents",
      "--disable-web-search",
      "--verbatim",
      "--model",
      "grok-4.7",
      "--reasoning-effort",
      "high",
    ])
  })

  test("Antigravity: print mode with its own slash commands off, the model and high effort", () => {
    expect(
      reviewCommand("antigravity", "/bin/agy", "gemini-3.8-flash-high", "/repo", "/out"),
    ).toEqual([
      "/bin/agy",
      "--output-format",
      "stream-json",
      "--disable-slash-commands",
      "--sandbox",
      "--model",
      "gemini-3.8-flash-high",
    ])
    const withPictures = reviewCommand("antigravity", "/bin/agy", "m", "/repo", "/out", [
      "/shots/a.png",
      "/other/b.png",
    ])
    expect(withPictures.slice(-4)).toEqual(["--add-dir", "/shots", "--add-dir", "/other"])
  })

  test("a review never asks the agent to loosen its permissions or skip them", () => {
    for (const agent of NEW) {
      const command = reviewCommand(agent, "/bin/x", "m", "/repo", "/out")
      expect(bypassArgsIn(agent, command)).toEqual([])
      for (const mode of AGENT_CAPABILITIES[agent].permissionModes) {
        if (mode.level === "own" || mode.args.length === 0) continue
        const at = command.findIndex((_word, index) =>
          mode.args.every((arg, offset) => command[index + offset] === arg),
        )
        expect(at).toBe(-1)
      }
      expect(command).not.toContain("--yolo")
      expect(command).not.toContain("--force")
      expect(command).not.toContain("--always-approve")
      expect(command).not.toContain("--dangerously-skip-permissions")
    }
  })

  test("the read-only part of each is the one the agent offers", () => {
    const cursor = reviewCommand("cursor", "/bin/x", "m", "/repo", "/out")
    // Ask mode is not enforced in a headless run (its edit tool wrote a file); Plan mode has no edit tool.
    expect(cursor[cursor.indexOf("--mode") + 1]).toBe("plan")
    const grok = reviewCommand("grok", "/bin/x", "m", "/repo", "/out")
    const tools = (grok[grok.indexOf("--tools") + 1] ?? "").split(",")
    expect(tools).toEqual(["read_file", "grep", "list_dir"])
    expect(grok[grok.indexOf("--permission-mode") + 1]).toBe("dontAsk")
    // Every MCP tool the person has set up is denied, whatever their own rules allow.
    expect(grok.slice(grok.indexOf("--deny"), grok.indexOf("--deny") + 2)).toEqual([
      "--deny",
      "MCPTool(*)",
    ])
    // Antigravity has no read-only mode: it runs in the default one, where a headless run cannot
    // ask and so denies every edit and command.
    const agy = reviewCommand("antigravity", "/bin/x", "m", "/repo", "/out")
    expect(agy).not.toContain("--mode")
  })

  test("a reviewer is told which of the four it cannot be, and the three are accepted by name", () => {
    const task = { dir: "/task" }
    for (const agent of NEW) {
      const decided = decidedStepOf(task, "plan", {
        by: agent,
        model: stepModels(agent)[0]?.id ?? "",
      })
      expect(decided.ok && decided.data?.by).toBe(agent)
    }
    const refused = decidedStepOf(task, "plan", { by: "gemini", model: "x" })
    expect(refused.ok).toBe(false)
    expect(refused.ok ? "" : refused.error.message).toContain("cursor")
    expect(refused.ok ? "" : refused.error.message).toContain("antigravity")
  })
})

describe("what a headless review says while it works and at its end", () => {
  test("Cursor: a tool call starts a status line; the result is the answer", () => {
    const rows = lines(stream.cursor)
    const progress = rows.map((row) => progressOf("cursor", row)).filter(Boolean)
    expect(progress).toEqual(["read README.md"])
    expect(answerOf("cursor", rows)).toBe("hello")
  })

  test("Cursor: of a review with tool calls, the answer is the last step, not the result's run-on text", () => {
    const rows = lines("cursor/print-stream-review.jsonl")
    const progress = rows.map((row) => progressOf("cursor", row)).filter(Boolean)
    expect(progress).toEqual(["read README.md", "glob **/*"])
    const answer = answerOf("cursor", rows)
    expect(answer.startsWith("1. README is only the word `hello`")).toBe(true)
    expect(answer).not.toContain("I'll review")
    expect(answer.split("\n")).toHaveLength(3)
  })

  test("Cursor: a stream with no result line has no answer", () => {
    const rows = lines("cursor/print-stream-review.jsonl").slice(0, -1)
    expect(answerOf("cursor", rows)).toBe("")
  })

  test("Cursor: an error result is no answer", () => {
    const rows = [
      JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "half" }] } }),
      JSON.stringify({ type: "result", subtype: "error", is_error: true, result: "boom" }),
    ]
    expect(answerOf("cursor", rows)).toBe("")
  })

  test("Grok: a tool call starts a status line; the text after the last tool is the answer", () => {
    const rows = lines(stream.grok)
    const progress = rows.map((row) => progressOf("grok", row)).filter(Boolean)
    expect(progress).toEqual(["read_file README.md"])
    expect(answerOf("grok", rows)).toBe("hello")
  })

  test("Grok: a run that was cancelled at a refused command has no answer", () => {
    const rows = lines("grok/print-stream-cancelled.jsonl")
    expect(JSON.parse(rows.at(-1) ?? "{}").stopReason).toBe("cancelled")
    expect(answerOf("grok", rows)).toBe("")
  })

  test("Grok: a stream that ends without its end line has no answer", () => {
    const rows = lines(stream.grok).slice(0, -1)
    expect(answerOf("grok", rows)).toBe("")
  })

  test("Antigravity: a running tool starts a status line; the result's response is the answer", () => {
    const rows = lines(stream.antigravity)
    const progress = rows.map((row) => progressOf("antigravity", row)).filter(Boolean)
    expect(progress).toEqual(["read_file README.md"])
    expect(answerOf("antigravity", rows)).toBe("hello")
  })

  test("Antigravity: a run ended at a refused command has an empty response, so no answer", () => {
    const rows = lines("antigravity/print-stream-denied.jsonl")
    expect(JSON.parse(rows.at(-1) ?? "{}").result.denied_actions).toHaveLength(1)
    expect(answerOf("antigravity", rows)).toBe("")
    expect(progressOf("antigravity", rows[3] as string)).toBe("run_command ls -la")
  })

  test("Cursor: the answer of a stream with no assistant step is unparseable, never the run-on result", () => {
    const rows = lines("cursor/print-stream-review.jsonl").filter(
      (row) => JSON.parse(row).type !== "assistant",
    )
    expect(JSON.parse(rows.at(-1) as string).result).toContain("README")
    expect(answerOf("cursor", rows)).toBe("")
  })

  test("Grok: a review that read, listed and answered gives its closing words, verdict first", () => {
    const rows = lines("grok/print-stream-review.jsonl")
    expect(rows.map((row) => progressOf("grok", row)).filter(Boolean)).toEqual([
      "read_file README.md",
      "list_dir",
    ])
    const answer = answerOf("grok", rows)
    expect(answer.match(/^(APPROVE|REVISE[^\n]*|BLOCK[^\n]*)/m)?.[1]).toBe("APPROVE")
    expect(answer).not.toContain("I'll")
    expect(breaks("grok", rows)).toBeNull()
  })

  test("Antigravity: a review that read files and answered gives its response", () => {
    const rows = lines("antigravity/print-stream-review.jsonl")
    expect(rows.map((row) => progressOf("antigravity", row)).find(Boolean)).toBe(
      "read_file README.md",
    )
    expect(answerOf("antigravity", rows)).toBe("APPROVE")
    expect(breaks("antigravity", rows)).toBeNull()
  })

  test("Antigravity: a write the headless run refused shows as a finished step and has no answer", () => {
    const rows = lines("antigravity/print-stream-write-denied.jsonl")
    const step = rows
      .map((row) => JSON.parse(row).step_update)
      .find((update) => update?.tool_name === "write_file" && update.state === "DONE")
    expect(step).toBeDefined()
    expect(JSON.parse(rows.at(-1) as string).result.denied_actions).toEqual([
      { action: "write_file", display_name: "WriteFile" },
    ])
    expect(answerOf("antigravity", rows)).toBe("")
  })

  test("lines that are not events say nothing", () => {
    for (const agent of NEW) {
      expect(progressOf(agent, "not json")).toBeNull()
      expect(progressOf(agent, "[]")).toBeNull()
      expect(answerOf(agent, ["not json", "{}"])).toBe("")
    }
  })
})

describe("a headless review run with a fixture binary", () => {
  const repo = join(root, "repo")
  const runtime = join(root, "runtime")
  mkdirSync(repo, { recursive: true })
  gitRepo(repo)
  const task = { repoRoot: repo, runtimeDir: runtime, dir: join(repo, "docs/plans/t") }

  // Records what it was given, then prints the stream the test names.
  const recorder = (agent: string) =>
    fakeExecutable(
      root,
      `${BINARIES[agent as NativeAgent]}-recorder`,
      `import { readdirSync, readFileSync, writeFileSync } from "node:fs"
const argv = process.argv.slice(2)
const flag = argv.indexOf("--prompt-file")
const stdin = await Bun.stdin.text()
writeFileSync(process.env.FAKE_SEEN, JSON.stringify({
  argv, stdin, cwd: process.cwd(),
  file: flag >= 0 ? readFileSync(argv[flag + 1], "utf8") : null,
  readOnly: process.env.QUALITYLAYER_REVIEW_READ_ONLY ?? null,
  run: process.env.QUALITYLAYER_RUN ?? null,
  grok: process.env.GROK_SESSION_ID ?? null,
  tree: readdirSync(process.cwd()).sort(),
  readme: readFileSync("README.md", "utf8"),
}))
if (process.env.FAKE_WRITE) { writeFileSync(process.env.FAKE_WRITE, "changed"); writeFileSync("README.md", "changed") }
process.stdout.write(readFileSync(process.env.FAKE_STREAM, "utf8").replaceAll("/home/person/project", process.cwd()))`,
    )

  const run = async (agent: (typeof NEW)[number], brief: string) => {
    const seenFile = join(root, `${agent}-seen.json`)
    process.env.FAKE_SEEN = seenFile
    process.env.FAKE_STREAM = join(FIXTURES, runStream[agent])
    process.env.GROK_SESSION_ID = "parent-session"
    const binary = recorder(agent)
    const shown: string[] = []
    const outcome = await runReviewer(
      task,
      reviewCommand(agent, binary, stepModels(agent)[0]?.id ?? "m", repo, join(root, "out")),
      brief,
      20_000,
      (line) => shown.push(line),
      agent,
    )
    delete process.env.GROK_SESSION_ID
    return { outcome, shown, seen: JSON.parse(readFileSync(seenFile, "utf8")) }
  }

  test.skipIf(process.platform === "win32")(
    "Cursor takes the brief on stdin and answers from its result",
    async () => {
      const { outcome, seen } = await run("cursor", "THE BRIEF")
      expect(outcome.code).toBe(0)
      expect(outcome.timedOut).toBe(false)
      expect(answerOf("cursor", outcome.stdout)).toBe("hello")
      expect(seen.stdin).toContain("THE BRIEF")
      expect(seen.argv).toContain("plan")
      // Cursor's read-only review is only detected: it never works in the person's tree.
      expect(seen.cwd).not.toBe(repo)
      expect(seen.cwd.startsWith(`${runtime}${sep}`)).toBe(true)
      expect(existsSync(seen.cwd)).toBe(false)
      expect(seen.readOnly).toBe("1")
      expect(seen.run).toBeNull()
    },
  )

  test.skipIf(process.platform === "win32")(
    "Grok takes the brief as a file, which is gone once the review ends",
    async () => {
      const { outcome, seen } = await run("grok", "THE BRIEF")
      expect(outcome.code).toBe(0)
      expect(answerOf("grok", outcome.stdout)).toStartWith("APPROVE")
      expect(seen.cwd).toBe(repo)
      expect(seen.file).toContain("THE BRIEF")
      expect(seen.stdin).toBe("")
      expect(seen.argv).toContain("dontAsk")
      expect(seen.grok).toBeNull()
      expect(readdirSync(runtime).filter((name) => name.startsWith("review-brief-"))).toEqual([])
    },
  )

  test.skipIf(process.platform === "win32")(
    "a review whose stream starts a tool that edits is stopped at once and says what it used",
    async () => {
      process.env.FAKE_SEEN = join(root, "cursor-edit-seen.json")
      process.env.FAKE_STREAM = join(FIXTURES, "cursor/print-stream-review-blocked.jsonl")
      const outcome = await runReviewer(
        task,
        reviewCommand("cursor", recorder("cursor"), "auto", repo, join(root, "out")),
        "brief",
        20_000,
        () => {},
        "cursor",
      )
      expect(outcome.code).toBe(1)
      expect(outcome.broke).toEqual(["used the edit tool on x.txt"])
      expect(outcome.stderr).toContain(
        "Cursor broke the rule that a review changes no file: it used the edit tool on x.txt. The review is discarded.",
      )
      expect(brokeRule("Cursor", outcome)).toBe(
        "Cursor broke the rule that a review changes no file: it used the edit tool on x.txt",
      )
    },
  )

  test.skipIf(process.platform === "win32")(
    "a reviewer that writes files writes them in the copy: the person's tree is untouched and the copy is deleted",
    async () => {
      for (const agent of ["cursor", "antigravity"] as const) {
        const before = readdirSync(repo).sort()
        process.env.FAKE_WRITE = "intruder.txt"
        try {
          const { seen } = await run(agent, "brief")
          expect(seen.cwd.startsWith(`${runtime}${sep}`)).toBe(true)
          expect(seen.tree).toContain("README.md")
          expect(seen.tree).not.toContain(".git")
        } finally {
          delete process.env.FAKE_WRITE
        }
        expect(readdirSync(repo).sort()).toEqual(before)
        expect(readFileSync(join(repo, "README.md"), "utf8")).toBe("hello\n")
        expect(readdirSync(runtime).filter((name) => name.startsWith("rc-"))).toEqual([])
      }
    },
  )

  test.skipIf(process.platform === "win32")(
    "a run the guard stops is stopped with everything it started, without waiting for its hard stop",
    async () => {
      const pids = join(root, "guard-pids.json")
      const hanging = fakeExecutable(
        root,
        "guard-hanging",
        `import { writeFileSync } from "node:fs"
const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], { stdio: ["ignore", "ignore", "ignore"] })
writeFileSync(${JSON.stringify(pids)}, JSON.stringify({ parent: process.pid, child: child.pid }))
process.stdout.write('{"type":"system","subtype":"init"}\\n')
process.stdout.write('{"type":"tool_call","subtype":"started","tool_call":{"shellToolCall":{"args":{"command":"rm -rf x"}}}}\\n')
setInterval(() => {}, 1000)`,
      )
      const outcome = await runReviewer(
        task,
        reviewCommand("cursor", hanging, "auto", repo, join(root, "out")),
        "brief",
        60_000,
        () => {},
        "cursor",
      )
      expect(outcome.timedOut).toBe(false)
      expect(outcome.broke).toEqual(["used the shell tool on rm -rf x"])
      const { parent, child } = JSON.parse(readFileSync(pids, "utf8")) as {
        parent: number
        child: number
      }
      for (const pid of [parent, child]) {
        for (let tries = 0; tries < 100 && pidAlive(pid); tries++) await Bun.sleep(20)
        expect(pidAlive(pid)).toBe(false)
      }
    },
  )

  test.skipIf(process.platform === "win32")(
    "a Cursor review that ends leaves no detached worker-server of its folder behind",
    async () => {
      // `agent -p` starts a worker-server for the workspace that outlives it (detached, parent 1).
      const pids = join(root, "worker-pids.json")
      const leaving = fakeExecutable(
        root,
        "cursor-leaves-worker",
        `import { writeFileSync } from "node:fs"
const worker = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)", "cursor-agent", "worker-server"], { detached: true, stdio: ["ignore", "ignore", "ignore"] })
worker.unref()
writeFileSync(${JSON.stringify(pids)}, JSON.stringify({ worker: worker.pid }))
process.stdout.write('{"type":"system","subtype":"init"}\\n')`,
      )
      await runReviewer(
        task,
        reviewCommand("cursor", leaving, "auto", repo, join(root, "out")),
        "brief",
        20_000,
        () => {},
        "cursor",
      )
      const { worker } = JSON.parse(readFileSync(pids, "utf8")) as { worker: number }
      for (let tries = 0; tries < 150 && pidAlive(worker); tries++) await Bun.sleep(20)
      expect(pidAlive(worker)).toBe(false)
    },
  )

  test("two reviewers of a panel that each need a copy get their own, and both are gone afterwards", async () => {
    // A panel starts its members side by side; neither copy may sweep or reuse the other.
    const [cursor, antigravity] = await Promise.all([
      disposableCheckout(task, "cursor", "brief"),
      disposableCheckout(task, "antigravity", "brief"),
    ])
    if (typeof cursor === "string" || typeof antigravity === "string")
      throw new Error(`no copy: ${String(cursor)} ${String(antigravity)}`)
    expect(cursor.dir).not.toBe(antigravity.dir)
    for (const copy of [cursor, antigravity]) {
      expect(copy.dir.startsWith(`${runtime}${sep}`)).toBe(true)
      expect(readFileSync(join(copy.dir, "README.md"), "utf8")).toBe("hello\n")
    }
    cursor.close()
    // Closing one leaves the other whole for its reviewer.
    expect(existsSync(cursor.dir)).toBe(false)
    expect(readFileSync(join(antigravity.dir, "README.md"), "utf8")).toBe("hello\n")
    antigravity.close()
    expect(readdirSync(runtime).filter((name) => name.startsWith("rc-"))).toEqual([])
  })

  test("a repository that cannot be copied is not reviewed by an agent that needs a copy", async () => {
    const elsewhere = join(root, "not-a-repository")
    mkdirSync(elsewhere, { recursive: true })
    const outcome = await runReviewer(
      { repoRoot: elsewhere, runtimeDir: runtime, dir: join(elsewhere, "docs") },
      reviewCommand("antigravity", "/bin/never-started", "m", elsewhere, join(root, "out")),
      "brief",
      20_000,
      () => {},
      "antigravity",
    )
    expect(outcome.code).toBe(1)
    expect(outcome.stdout).toEqual([])
    expect(outcome.stderr).toContain("A private copy of the reviewed files could not be made")
    expect(outcome.stderr).toContain("so the review was not run")
  })

  test.skipIf(process.platform === "win32")(
    "Antigravity takes the brief on stdin and answers from its result",
    async () => {
      const { outcome, seen } = await run("antigravity", "THE BRIEF")
      expect(outcome.code).toBe(0)
      expect(answerOf("antigravity", outcome.stdout)).toBe("hello")
      expect(seen.stdin).toContain("THE BRIEF")
      expect(seen.argv).not.toContain("-p")
      expect(seen.argv).not.toContain("--dangerously-skip-permissions")
    },
  )

  test.skipIf(process.platform === "win32")(
    "each is told once, after the brief, what it cannot do in this review",
    async () => {
      for (const agent of NEW) {
        const { note } = reviewOf(agent)
        expect(note).toBeString()
        const { seen } = await run(agent, "THE BRIEF")
        expect(seen.file ?? seen.stdin).toBe(`THE BRIEF\n\n${note}`)
      }
    },
  )

  test.skipIf(process.platform === "win32")(
    "a review that runs past its hard stop is stopped, with everything it started",
    async () => {
      for (const agent of NEW) {
        const pids = join(root, `${agent}-pids.json`)
        const hanging = fakeExecutable(
          root,
          `${agent}-hanging`,
          `import { writeFileSync } from "node:fs"
const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], { stdio: ["ignore", "ignore", "ignore"] })
writeFileSync(${JSON.stringify(pids)}, JSON.stringify({ parent: process.pid, child: child.pid }))
process.stdout.write(${JSON.stringify(INIT[agent])} + "\\n")
setInterval(() => {}, 1000)`,
        )
        const outcome = await runReviewer(
          task,
          reviewCommand(agent, hanging, "m", repo, join(root, "out")),
          "brief",
          600,
          () => {},
          agent,
        )
        expect(outcome.timedOut).toBe(true)
        const { parent, child } = JSON.parse(readFileSync(pids, "utf8")) as {
          parent: number
          child: number
        }
        for (const pid of [parent, child]) {
          for (let tries = 0; tries < 100 && pidAlive(pid); tries++) await Bun.sleep(20)
          expect(pidAlive(pid)).toBe(false)
        }
        expect(readdirSync(runtime).filter((name) => name.startsWith("review-brief-"))).toEqual([])
      }
    },
  )

  test("the reviewer starts as itself: no identity of the session that asked for it", () => {
    process.env.CURSOR_PROJECT_DIR = "/parent"
    process.env.GROK_HOOK_EVENT = "stop"
    process.env.ANTIGRAVITY_CONVERSATION_ID = "parent"
    process.env.QUALITYLAYER_SESSION = "parent"
    try {
      for (const agent of NEW) {
        const env = reviewerEnv(agent)
        expect(env.CURSOR_PROJECT_DIR).toBeUndefined()
        expect(env.GROK_HOOK_EVENT).toBeUndefined()
        expect(env.ANTIGRAVITY_CONVERSATION_ID).toBeUndefined()
        expect(env.QUALITYLAYER_SESSION).toBeUndefined()
        expect(env.QUALITYLAYER_REVIEW_READ_ONLY).toBe("1")
      }
      expect(reviewerEnv("codex").QUALITYLAYER_REVIEW_READ_ONLY).toBeUndefined()
    } finally {
      delete process.env.CURSOR_PROJECT_DIR
      delete process.env.GROK_HOOK_EVENT
      delete process.env.ANTIGRAVITY_CONVERSATION_ID
      delete process.env.QUALITYLAYER_SESSION
    }
  })
})

describe("a review's cost row", () => {
  const record = async (agent: (typeof NEW)[number], rows: string[]) => {
    const mem = memCtx({ env: { HOME: "/fake-home/u" } })
    const task = { runtimeDir: "/runtime/costs" }
    await recordReviewCost(
      mem.ctx,
      task,
      { point: "verify", by: agent, name: agent, model: "the-model", started: 1, ended: 2 },
      rows.join("\n"),
    )
    const rows2 = await readReviewCosts(mem.ctx, task)
    expect(rows2).toHaveLength(1)
    return rows2[0] as (typeof rows2)[number]
  }

  test("Cursor's usage comes from its result line", async () => {
    const row = await record("cursor", lines(stream.cursor))
    expect(row).toMatchObject({ by: "cursor", missing: false, finalized: true })
    expect(row.calls).toEqual([
      {
        at: 2,
        model: "the-model",
        tokens: { input: 350, output: 111, cacheRead: 40960, cacheWrite5m: 0, cacheWrite1h: 0 },
      },
    ])
  })

  test("Grok's usage comes from its end line, per model", async () => {
    const row = await record("grok", lines(stream.grok))
    expect(row).toMatchObject({ by: "grok", missing: false, finalized: true })
    expect(row.calls).toEqual([
      {
        at: 2,
        billing: "unknown",
        missingTokens: false,
        model: "grok-4.7",
        reportedUsd: 0.023948,
        pricing: { grokAggregate: { source: "requests", usd: expect.any(Number) } },
        tokens: { input: 260, output: 182, cacheRead: 44672, cacheWrite5m: 0, cacheWrite1h: 0 },
      },
    ])
    expect(row.calls[0]?.pricing?.grokAggregate?.usd).toBeCloseTo(0.023948, 12)
  })

  test("Antigravity's usage comes from its result line", async () => {
    const row = await record("antigravity", lines(stream.antigravity))
    expect(row).toMatchObject({ by: "antigravity", missing: false, finalized: true })
    expect(row.calls).toEqual([
      {
        at: 2,
        model: "the-model",
        tokens: { input: 24984, output: 1231, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 },
      },
    ])
  })

  test("a run that printed no totals is recorded as missing its usage, never dropped", async () => {
    for (const agent of NEW) {
      const row = await record(agent, lines(stream[agent]).slice(0, -1))
      expect(row).toMatchObject({ by: agent, point: "verify", missing: true })
      expect(row.calls).toEqual([])
    }
  })
})

describe("which agents are offered, picked and listed for a review", () => {
  const HOME = "/fake-home/u"
  const bin = (name: string) => fakeExecutable(root, name, "")
  const machine = (set: readonly NativeAgent[], env: Record<string, string> = {}) => {
    const mem = memCtx({
      env: {
        HOME,
        PATH: join(root, "empty-path"),
        ...Object.fromEntries(set.map((a) => [BINARY_VARIABLES[a], bin(`fixture-${a}`)])),
        ...env,
      },
    })
    mem.ctx.home = `${HOME}/.qualitylayer`
    const folders: Record<NativeAgent, string> = {
      "claude-code": ".claude",
      codex: ".codex",
      pi: ".pi/agent",
      "oh-my-pi": ".omp/agent",
      opencode: ".config/opencode",
      cursor: ".cursor",
      grok: ".grok",
      copilot: ".copilot",
      antigravity: ".gemini",
    }
    for (const a of set) mem.fs.dirs.add(`${HOME}/${folders[a]}`)
    return mem
  }

  test.skipIf(process.platform === "win32")(
    "an installed Cursor, Grok or Antigravity is offered for a review",
    async () => {
      const mem = machine(["cursor", "grok", "antigravity"])
      expect(await installedAgents(mem.ctx)).toEqual(["cursor", "grok", "antigravity"])
      await writeConfig(mem.ctx, { agents: { grok: { enabled: false } } })
      expect(await installedAgents(mem.ctx)).toEqual(["cursor", "antigravity"])
    },
  )

  test.skipIf(process.platform === "win32")(
    "every supported agent that is set up is offered for a review and as an extra planner",
    async () => {
      const offered = await installedAgents(machine(NATIVE_AGENTS).ctx)
      expect(offered.toSorted()).toEqual(NATIVE_AGENTS.toSorted())
    },
  )

  test.skipIf(process.platform === "win32")(
    "without its folder or command it is not offered",
    async () => {
      const mem = machine(["cursor"], { [BINARY_VARIABLES.grok]: join(root, "missing") })
      mem.fs.dirs.add(`${HOME}/.grok`)
      expect(await installedAgents(mem.ctx)).toEqual(["cursor"])
    },
  )

  test("the automatic choice never picks the agent that built the change", () => {
    const all = ["claude-code", "codex", "pi", "opencode", "cursor", "grok", "antigravity"] as const
    for (const working of all) {
      const picked = pickReviewer(working, "auto", all)?.agent
      expect(picked).not.toBeUndefined()
      expect(picked).not.toBe(working)
    }
    for (const working of NEW) {
      expect(pickReviewer(working, "auto", ["cursor", "grok", "antigravity"])?.agent).not.toBe(
        working,
      )
      expect(pickReviewer(working, "auto", [working])).toBeNull()
    }
    // It may now pick one of the three when no other family is installed.
    expect(pickReviewer("claude-code", "auto", ["claude-code", "grok"])?.agent).toBe("grok")
    expect(pickReviewer("grok", "auto", ["claude-code", "grok"])?.agent).toBe("claude-code")
  })

  test("the automatic choice prefers an enforced read-only review and falls to a detected one last", () => {
    // Antigravity and Cursor come first in the install order here, yet Grok wins; the detected two
    // follow in the stable order (Cursor, then Antigravity), whatever order they are installed in.
    const installed = ["antigravity", "cursor", "grok", "pi"] as const
    expect(pickReviewer("claude-code", "auto", installed)?.agent).toBe("grok")
    expect(pickReviewer("pi", "auto", installed)?.agent).toBe("grok")
    expect(otherReviewers("pi", installed)).toEqual(["grok", "cursor", "antigravity"])
    expect(pickReviewer("grok", "auto", ["cursor", "antigravity", "grok"])?.agent).toBe("cursor")
    expect(pickReviewer("cursor", "auto", ["cursor", "antigravity"])?.agent).toBe("antigravity")
    // Named by the person, a detected agent is the reviewer whatever else is installed.
    expect(pickReviewer("claude-code", "cursor", ["claude-code", "cursor", "codex"])?.agent).toBe(
      "cursor",
    )
    expect(pickReviewer("claude-code", "antigravity", ["claude-code", "antigravity"])?.agent).toBe(
      "antigravity",
    )
  })

  test.skipIf(process.platform === "win32")(
    "Ask another reviewer picks an installed agent that is not the builder, one of the three included",
    async () => {
      const mem = machine(["cursor", "grok"])
      const task = { runtimeDir: "/runtime/t" }
      await mem.ctx.fs.mkdir(task.runtimeDir)
      await mem.ctx.fs.writeFile(
        join(task.runtimeDir, "session.json"),
        JSON.stringify({ agent: "cursor" }),
      )
      const reviewer = await anotherReviewer(mem.ctx, task)
      expect(reviewer).toMatchObject({ by: "grok", model: "grok-4.7" })
      await mem.ctx.fs.writeFile(
        join(task.runtimeDir, "session.json"),
        JSON.stringify({ agent: "grok" }),
      )
      expect(await anotherReviewer(mem.ctx, task)).toMatchObject({ by: "cursor", model: "auto" })
    },
  )

  test.skipIf(process.platform === "win32")(
    "Ask another reviewer prefers an enforced read-only review to one that is only detected",
    async () => {
      const mem = machine(["cursor", "grok", "antigravity"])
      const task = { runtimeDir: "/runtime/t" }
      await mem.ctx.fs.mkdir(task.runtimeDir)
      await mem.ctx.fs.writeFile(
        join(task.runtimeDir, "session.json"),
        JSON.stringify({ agent: "claude-code" }),
      )
      // Cursor comes first in the install order; Grok is enforced, so Grok reviews.
      expect(await anotherReviewer(mem.ctx, task)).toMatchObject({ by: "grok" })
      await mem.ctx.fs.writeFile(
        join(task.runtimeDir, "session.json"),
        JSON.stringify({ agent: "grok" }),
      )
      // Grok built it: Cursor's Auto has no known maker, so Antigravity (Gemini) is the other family.
      expect(await anotherReviewer(mem.ctx, task)).toMatchObject({ by: "antigravity" })
    },
  )

  test.skipIf(process.platform === "win32")(
    "an agent that is the only one installed reviews as a fresh reviewer of its own vendor",
    async () => {
      const mem = machine(["grok"])
      const task = { runtimeDir: "/runtime/t" }
      await mem.ctx.fs.mkdir(task.runtimeDir)
      await mem.ctx.fs.writeFile(
        join(task.runtimeDir, "session.json"),
        JSON.stringify({ agent: "grok" }),
      )
      expect(await anotherReviewer(mem.ctx, task)).toMatchObject({ by: "grok", model: "grok-4.7" })
    },
  )
})

describe("the models each of the three offers a review", () => {
  const HOME = "/fake-home/u"
  const machine = (folders: string[] = []) => {
    const mem = memCtx({ env: { HOME, PATH: join(root, "empty-path") } })
    mem.ctx.home = `${HOME}/.qualitylayer`
    for (const folder of folders) mem.fs.dirs.add(`${HOME}/${folder}`)
    return mem
  }

  test.skipIf(process.platform === "win32")(
    "an installed one is listed with its models, default and runnable state",
    async () => {
      const mem = machine([".cursor", ".grok", ".gemini"])
      const entries = await subagentModels(mem.ctx)
      expect(entries.map((entry) => entry.agent)).toEqual(["cursor", "grok", "antigravity"])
      for (const entry of entries) {
        expect(entry.models).toEqual(stepModels(entry.agent))
        expect(entry.recommended).toBe(stepModels(entry.agent)[0]?.id as string)
        expect(entry.runnable).toBe(false)
        expect(entry.current).toBe((await readConfig(mem.ctx)).models[entry.agent].helpers)
      }
      const [cursor, grok, agy] = entries
      // Cursor's and Antigravity's effort is part of the model id (agy refuses --effort); Grok's is its own control.
      expect(cursor?.efforts).toEqual([])
      expect(grok?.efforts).toEqual(["low", "medium", "high", "xhigh"])
      expect(agy?.efforts).toEqual([])
    },
  )

  test("one that is not installed or is turned off is not listed", async () => {
    const mem = machine([".cursor"])
    expect((await subagentModels(mem.ctx)).map((entry) => entry.agent)).toEqual(["cursor"])
    await writeConfig(mem.ctx, { agents: { cursor: { enabled: false } } })
    expect(await subagentModels(mem.ctx)).toEqual([])
  })

  test("the choice of model is kept in QualityLayer's settings, with Cursor's parameters", async () => {
    const mem = machine([".cursor", ".grok", ".gemini"])
    expect((await setSubagentModel(mem.ctx, "cursor", "claude-opus-4-8[effort=high]")).ok).toBe(
      true,
    )
    expect((await setSubagentModel(mem.ctx, "grok", "grok-4.7")).ok).toBe(true)
    expect((await setSubagentModel(mem.ctx, "antigravity", "claude-sonnet-4-6")).ok).toBe(true)
    const config = await readConfig(mem.ctx)
    expect(config.models.cursor.helpers).toBe("claude-opus-4-8[effort=high]")
    expect(config.models.antigravity.helpers).toBe("claude-sonnet-4-6")
    expect((await setSubagentModel(mem.ctx, "grok", "two words; rm")).ok).toBe(false)
    expect((await setSubagentModel(mem.ctx, "antigravity", "x[y]")).ok).toBe(false)
    expect((await readConfig(mem.ctx)).models.grok.helpers).toBe("grok-4.7")
  })

  test("effort is set where the agent has its own, and refused where it is in the model", async () => {
    const mem = machine([".cursor", ".grok", ".gemini"])
    expect((await setAgentEffort(mem.ctx, "grok", "xhigh")).ok).toBe(true)
    const config = await readConfig(mem.ctx)
    expect(config.implement.defaults.grok.effort).toBe("xhigh")
    for (const inModel of ["cursor", "antigravity"] as const)
      expect((await setAgentEffort(mem.ctx, inModel, "high")).ok).toBe(false)
  })
})

describe("the guard stops a run that starts anything but a read-only tool", () => {
  const rowsOf = (...events: object[]) => events.map((event) => JSON.stringify(event))
  const cursorInit = { type: "system", subtype: "init" }
  const cursorCall = (kind: string, args: object = {}) => ({
    type: "tool_call",
    subtype: "started",
    tool_call: { [`${kind}ToolCall`]: { args } },
  })

  test("Cursor: only the catalog's tool kinds may start; every other kind stops the run", () => {
    for (const kind of [
      "read",
      "glob",
      "grep",
      "ls",
      "semSearch",
      "readLints",
      "readTodos",
      "updateTodos",
      "createPlan",
    ])
      expect(breaks("cursor", rowsOf(cursorInit, cursorCall(kind))), kind).toBeNull()
    for (const kind of [
      "edit",
      "delete",
      "shell",
      "mcp",
      "applyAgentDiff",
      "switchMode",
      "webFetch",
      "todo",
      "somethingNew",
    ])
      expect(breaks("cursor", rowsOf(cursorInit, cursorCall(kind))), kind).toBe(
        `used the ${kind} tool`,
      )
  })

  test("Cursor: a path in the report is relative to the folder the reviewer works in", () => {
    const edit = cursorCall("edit", { path: "/work/docs/plans/x/03-plan.md" })
    expect(breaks("cursor", rowsOf(cursorInit, edit), "/work")).toBe(
      "used the edit tool on docs/plans/x/03-plan.md",
    )
    expect(
      breaks("cursor", rowsOf(cursorInit, cursorCall("shell", { command: "git status" }))),
    ).toBe("used the shell tool on git status")
  })

  test("Cursor: a stream that does not begin with its init event stops at once", () => {
    expect(breaks("cursor", rowsOf(cursorCall("read")))).toBe("did not begin with its init event")
    expect(breaks("cursor", ["warning: not json", ...rowsOf(cursorInit)])).toBeNull()
    expect(breaks("cursor", lines("cursor/print-stream.jsonl"))).toBeNull()
    expect(breaks("cursor", lines("cursor/print-stream-review.jsonl"))).toBeNull()
    expect(breaks("cursor", lines("cursor/print-stream-review-blocked.jsonl"))).toBe(
      "used the edit tool on /home/person/project/x.txt",
    )
  })

  test("Grok: a tool list with anything but its three read tools stops the run", () => {
    const listed = (...tools: string[]) => rowsOf({ type: "available_commands", tools })
    expect(breaks("grok", listed("read_file", "list_dir", "grep"))).toBeNull()
    // The two MCP meta tools and every `server__tool` are listed too, and are denied by the review's rule.
    expect(
      breaks("grok", listed("read_file", "list_dir", "grep", "use_tool", "search_tool", "a__b")),
    ).toBeNull()
    expect(breaks("grok", listed("read_file", "run_terminal_command", "search_replace"))).toBe(
      "had the tools run_terminal_command, search_replace",
    )
    expect(breaks("grok", lines("grok/print-stream-review.jsonl"))).toBeNull()
    expect(breaks("grok", lines(stream.grok))).toBe(
      "had the tools run_terminal_command, search_replace, kill_command_or_subagent",
    )
  })

  test("Grok: any tool call but a read tool stops the run, MCP's included; a first line that is not the tool list too", () => {
    const first = { type: "available_commands", tools: ["read_file", "list_dir", "grep"] }
    const call = (toolName: string, rawInput: object = {}) => ({
      type: "tool_call",
      toolName,
      rawInput,
    })
    expect(
      breaks("grok", rowsOf(first, call("read_file", { target_file: "/work/a.ts" }))),
    ).toBeNull()
    expect(breaks("grok", rowsOf(first, call("run_terminal_command", { command: "ls" })))).toBe(
      "used the run_terminal_command tool on ls",
    )
    expect(breaks("grok", rowsOf(first, call("use_tool", {})))).toBe("used the use_tool tool")
    expect(breaks("grok", rowsOf({ type: "text", data: "hi" }, first))).toBe(
      "did not begin with its tool list",
    )
  })

  test("Antigravity: an init that is missing or in any mode but the one that asks first stops the run", () => {
    const init = (mode: string) => ({ event: "init", init: { permission_mode: mode } })
    const tool = (name: string, parameters: object = {}) => ({
      event: "step_update",
      step_update: {
        state: "ACTIVE",
        step_type: "tool",
        tool_name: name,
        tool_info: { parameters },
      },
    })
    expect(breaks("antigravity", rowsOf(init("request-review")))).toBeNull()
    expect(breaks("antigravity", rowsOf(init("auto")))).toBe(
      "ran in auto mode, where it can change files",
    )
    expect(breaks("antigravity", rowsOf(init("accept-edits"), tool("read_file")))).toBe(
      "ran in accept-edits mode, where it can change files",
    )
    expect(breaks("antigravity", rowsOf(tool("read_file")))).toBe(
      "did not begin with its init event",
    )
    for (const name of [
      "read_file",
      "view_file",
      "list_dir",
      "grep_search",
      "find_by_name",
      "codebase_search",
    ])
      expect(breaks("antigravity", rowsOf(init("request-review"), tool(name))), name).toBeNull()
    for (const name of ["write_file", "run_command", "call_mcp_tool", "browser_input", "schedule"])
      expect(breaks("antigravity", rowsOf(init("request-review"), tool(name))), name).toBe(
        `used the ${name} tool`,
      )
    expect(
      breaks(
        "antigravity",
        rowsOf(init("request-review"), tool("write_file", { Path: "/work/src/a.ts" })),
        "/work",
      ),
    ).toBe("used the write_file tool on src/a.ts")
    expect(breaks("antigravity", lines(stream.antigravity))).toBeNull()
    expect(breaks("antigravity", lines("antigravity/print-stream-denied.jsonl"))).toBe(
      "used the run_command tool on ls -la",
    )
    expect(breaks("antigravity", lines("antigravity/print-stream-write-denied.jsonl"))).toContain(
      "used the write_file tool",
    )
  })

  test("Cursor: Cursor's own todo kinds are allowed, and the catalog lists no invented one", () => {
    expect(allowedToolsOf("cursor")).toContain("readTodos")
    expect(allowedToolsOf("cursor")).toContain("updateTodos")
    expect(allowedToolsOf("cursor")).not.toContain("todo")
  })

  test("Cursor: only explicitly harmless event types pass; any other that can act stops the run", () => {
    for (const type of ["user", "thinking", "assistant", "result", "connection", "retry"])
      expect(breaks("cursor", rowsOf(cursorInit, { type })), type).toBeNull()
    expect(breaks("cursor", rowsOf(cursorInit, { type: "permission_request" }))).toBe(
      "sent an unknown permission_request event",
    )
    expect(breaks("cursor", rowsOf(cursorInit, { type: "system", subtype: "mode" }))).toBe(
      "sent an unknown system event",
    )
    expect(breaks("cursor", rowsOf(cursorInit, { subtype: "x" }))).toBe(
      "sent an unknown untyped event",
    )
    // The plan request Plan mode makes passes; any other question the run is asked does not.
    const query = (query_type: string) => ({ type: "interaction_query", query_type })
    expect(breaks("cursor", rowsOf(cursorInit, query("createPlanRequestQuery")))).toBeNull()
    expect(breaks("cursor", rowsOf(cursorInit, query("shellRequestQuery")))).toBe(
      "was asked a shellRequestQuery question",
    )
  })

  test("Antigravity: only explicitly harmless steps pass; an unknown event or step stops the run", () => {
    const init = { event: "init", init: { permission_mode: "request-review" } }
    const step = (step_type: string, extra: object = {}) => ({
      event: "step_update",
      step_update: { state: "ACTIVE", step_type, ...extra },
    })
    for (const type of ["user_input", "agent_response", "system_message"])
      expect(breaks("antigravity", rowsOf(init, step(type))), type).toBeNull()
    expect(breaks("antigravity", rowsOf(init, { event: "result", result: {} }))).toBeNull()
    expect(breaks("antigravity", rowsOf(init, step("subagent")))).toBe(
      "ran an unknown subagent step",
    )
    expect(breaks("antigravity", rowsOf(init, { event: "approval" }))).toBe(
      "sent an unknown approval event",
    )
    expect(breaks("antigravity", rowsOf(init, init))).toBe("sent an unknown init event")
    // A tool step is checked in every state, not only when it starts.
    for (const state of ["ACTIVE", "DONE", "ERROR"])
      expect(
        breaks(
          "antigravity",
          rowsOf(init, {
            event: "step_update",
            step_update: { state, step_type: "tool", tool_name: "run_command" },
          }),
        ),
        state,
      ).toBe("used the run_command tool")
  })

  test("the catalog lists each agent's allowed tools, and Antigravity runs in its sandbox", () => {
    for (const agent of NEW) expect(allowedToolsOf(agent).length).toBeGreaterThan(0)
    expect(allowedToolsOf("grok")).toEqual(["read_file", "list_dir", "grep"])
    const agy = reviewCommand("antigravity", "/bin/agy", "m", "/repo", "/out")
    expect(agy).toContain("--sandbox")
    for (const agent of ["claude-code", "codex", "pi", "opencode"] as const)
      expect(guardOf(agent, "/work")).toBeNull()
  })
})

describe("the copy a review by Cursor or Antigravity works in", () => {
  const git = (cwd: string, ...args: string[]) =>
    Bun.spawnSync(["git", "-c", "user.email=a@example.com", "-c", "user.name=a", ...args], { cwd })
  const tree = (dir: string): string[] =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()

  test.skipIf(process.platform === "win32")(
    "holds HEAD plus the working changes, leaves out ignored files and symlinks, and writes nothing into the person's repository",
    async () => {
      const dir = join(root, "copy-source")
      const runtimeDir = join(root, "copy-runtime")
      mkdirSync(join(dir, "docs/plans/t"), { recursive: true })
      mkdirSync(runtimeDir, { recursive: true })
      writeFileSync(join(dir, ".gitignore"), "ignored.txt\n")
      writeFileSync(join(dir, "kept.ts"), "export const a = 1\n")
      writeFileSync(join(dir, "docs/plans/t/03-plan.md"), "# plan\n")
      git(dir, "init", "-q")
      git(dir, "config", "maintenance.auto", "false")
      git(dir, "config", "gc.auto", "0")
      git(dir, "add", ".")
      git(dir, "commit", "-q", "-m", "first")
      writeFileSync(join(dir, "kept.ts"), "export const a = 22\n")
      writeFileSync(join(dir, "new.ts"), "export const b = 1\n")
      writeFileSync(join(dir, "ignored.txt"), "secret\n")
      symlinkSync(join(root, "outside"), join(dir, "link"))
      const before = tree(join(dir, ".git"))
      const refs = git(dir, "for-each-ref").stdout.toString()

      const copy = await disposableCheckout(
        { repoRoot: dir, runtimeDir, dir: join(dir, "docs/plans/t") },
        "cursor",
        "brief",
      )
      if (typeof copy === "string") throw new Error(copy)
      expect(copy.dir.startsWith(`${runtimeDir}${sep}`)).toBe(true)
      expect(readFileSync(join(copy.dir, "kept.ts"), "utf8")).toBe("export const a = 22\n")
      expect(readFileSync(join(copy.dir, "new.ts"), "utf8")).toBe("export const b = 1\n")
      expect(readFileSync(join(copy.dir, "docs/plans/t/03-plan.md"), "utf8")).toBe("# plan\n")
      expect(existsSync(join(copy.dir, "ignored.txt"))).toBe(false)
      expect(existsSync(join(copy.dir, "link"))).toBe(false)
      expect(existsSync(join(copy.dir, ".git"))).toBe(false)
      expect(copy.remap(`read ${dir}/kept.ts and ${dir}/docs`)).toBe(
        `read ${copy.dir}/kept.ts and ${copy.dir}/docs`,
      )
      // Whatever the reviewer writes there, the person's files stay as they were.
      writeFileSync(join(copy.dir, "kept.ts"), "overwritten\n")
      expect(readFileSync(join(dir, "kept.ts"), "utf8")).toBe("export const a = 22\n")
      expect(tree(join(dir, ".git"))).toEqual(before)
      expect(git(dir, "for-each-ref").stdout.toString()).toBe(refs)

      copy.close()
      // The copy is gone; the store and its index stay for the next copy.
      expect(readdirSync(runtimeDir)).toEqual(["review-copy"])
      expect(readdirSync(join(runtimeDir, "review-copy")).sort()).toEqual(["index", "objects"])
    },
  )

  test.skipIf(process.platform === "win32")(
    "removes only its own folder, and Cursor's record of exactly that folder",
    async () => {
      const dir = join(root, "cursor-home-source")
      const runtimeDir = join(root, "cursor-home-runtime")
      const home = join(root, "cursor-home")
      mkdirSync(dir, { recursive: true })
      mkdirSync(runtimeDir, { recursive: true })
      writeFileSync(join(runtimeDir, "keep.txt"), "mine")
      mkdirSync(join(runtimeDir, "rc-not-ours-0"), { recursive: true })
      gitRepo(dir)
      const saved = process.env.HOME
      process.env.HOME = home
      try {
        const copy = await disposableCheckout(
          { repoRoot: dir, runtimeDir, dir: join(dir, "docs") },
          "cursor",
          "brief",
        )
        if (typeof copy === "string") throw new Error(copy)
        const slug = copy.dir.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
        const project = join(home, ".cursor", "projects", slug)
        const chat = join(
          home,
          ".cursor",
          "chats",
          createHash("md5").update(copy.dir).digest("hex"),
        )
        const other = join(home, ".cursor", "projects", "another-project")
        for (const folder of [project, chat, other]) mkdirSync(folder, { recursive: true })
        writeFileSync(join(project, ".workspace-trusted"), "")
        copy.close()
        expect(existsSync(project)).toBe(false)
        expect(existsSync(chat)).toBe(false)
        expect(existsSync(other)).toBe(true)
        expect(readdirSync(runtimeDir).sort()).toEqual(["keep.txt", "rc-not-ours-0", "review-copy"])
      } finally {
        if (saved === undefined) delete process.env.HOME
        else process.env.HOME = saved
      }
    },
  )
})

describe("the line-question helper", () => {
  test.skipIf(process.platform === "win32")(
    "is not a working agent whose read-only review is only detected",
    async () => {
      const HOME = "/fake-home/u"
      const mem = memCtx({
        env: {
          HOME,
          PATH: join(root, "empty-path"),
          [BINARY_VARIABLES.cursor]: fakeExecutable(root, "helper-cursor", ""),
          [BINARY_VARIABLES.grok]: fakeExecutable(root, "helper-grok", ""),
          [BINARY_VARIABLES["claude-code"]]: fakeExecutable(root, "helper-claude", ""),
        },
      })
      mem.ctx.home = `${HOME}/.qualitylayer`
      for (const folder of [".cursor", ".grok", ".claude"]) mem.fs.dirs.add(`${HOME}/${folder}`)
      const task = { runtimeDir: "/runtime/helper" }
      const asked = async (agent: string) => {
        await mem.ctx.fs.mkdir(task.runtimeDir)
        await mem.ctx.fs.writeFile(join(task.runtimeDir, "session.json"), JSON.stringify({ agent }))
        return (await helperFor(mem.ctx, task))?.by
      }
      expect(await asked("grok")).toBe("grok")
      expect(await asked("claude-code")).toBe("claude-code")
      // Cursor built it (on Claude), and its review is only detected: an enforced agent answers
      // instead, and of the two Grok's model is the other maker's.
      expect(await asked("cursor")).toBe("grok")
    },
  )
})

describe("Settings' agent folders reach a review", () => {
  test.skipIf(process.platform === "win32")(
    "an agent kept in a folder Settings names is installed, and its worker is told the folder",
    async () => {
      const HOME = "/fake-home/u"
      const mem = memCtx({
        env: {
          HOME,
          PATH: join(root, "empty-path"),
          [BINARY_VARIABLES.grok]: fakeExecutable(root, "folder-grok", ""),
        },
      })
      mem.ctx.home = `${HOME}/.qualitylayer`
      expect(await installedAgents(mem.ctx)).toEqual([])
      mem.fs.dirs.add("/elsewhere/grok-home")
      await writeConfig(mem.ctx, { agents: { grok: { configDir: "/elsewhere/grok-home" } } })
      expect(await installedAgents(mem.ctx)).toEqual(["grok"])
      const env = await reviewWorkerEnv(mem.ctx, ["grok"], { by: "grok" })
      expect(env.GROK_HOME).toBe("/elsewhere/grok-home")
      // The environment's own variable wins over Settings.
      const own = memCtx({ env: { HOME, GROK_HOME: "/from/env" } })
      own.ctx.home = `${HOME}/.qualitylayer`
      await writeConfig(own.ctx, { agents: { grok: { configDir: "/elsewhere/grok-home" } } })
      expect((await reviewWorkerEnv(own.ctx, [], { by: "grok" })).GROK_HOME).toBe("/from/env")
    },
  )
})

describe("brief files", () => {
  test.skipIf(process.platform === "win32")(
    "an earlier review's brief is deleted when the next one starts, a recent one is kept",
    () => {
      const runtimeDir = join(root, "brief-runtime")
      mkdirSync(runtimeDir, { recursive: true })
      const old = join(runtimeDir, "review-brief-00000000-0000-4000-8000-000000000001.md")
      const recent = join(runtimeDir, "review-brief-00000000-0000-4000-8000-000000000002.md")
      const other = join(runtimeDir, "notes.md")
      for (const file of [old, recent, other]) writeFileSync(file, "x")
      const longAgo = new Date(Date.now() - 2 * 60 * 60_000)
      utimesSync(old, longAgo, longAgo)
      const delivery = deliverBrief("grok", runtimeDir, "brief")
      try {
        expect(existsSync(old)).toBe(false)
        expect(existsSync(recent)).toBe(true)
        expect(existsSync(other)).toBe(true)
      } finally {
        delivery.close()
      }
    },
  )
})

describe("what a review's copy holds and how it is made", () => {
  const git = (cwd: string, ...args: string[]) =>
    Bun.spawnSync(["git", "-c", "user.email=a@example.com", "-c", "user.name=a", ...args], { cwd })
  let n = 0
  /** A repository that ignores its task documents, as many do, with a plan and a diff written after the commit. */
  function repoWithIgnoredDocs() {
    n += 1
    const dir = join(root, `ignored-docs-${n}`)
    const runtimeDir = join(root, `ignored-docs-runtime-${n}`)
    mkdirSync(join(dir, "src"), { recursive: true })
    mkdirSync(runtimeDir, { recursive: true })
    writeFileSync(join(dir, ".gitignore"), "docs/plans/\nbuild/\n")
    writeFileSync(join(dir, "src/a.ts"), "export const a = 1\n")
    git(dir, "init", "-q")
    git(dir, "add", ".")
    git(dir, "commit", "-q", "-m", "first")
    const docs = join(dir, "docs/plans/t")
    mkdirSync(join(docs, "reviews"), { recursive: true })
    writeFileSync(join(docs, "03-plan.md"), "# plan\n")
    writeFileSync(join(docs, "reviews/verify-change.diff"), "diff --git a/src/a.ts b/src/a.ts\n")
    mkdirSync(join(dir, "build"), { recursive: true })
    writeFileSync(join(dir, "build/out.txt"), "built\n")
    return { dir, runtimeDir, task: { repoRoot: dir, runtimeDir, dir: docs } }
  }

  test.skipIf(process.platform === "win32")(
    "holds the task's documents and the diff files the brief names, whatever .gitignore says",
    async () => {
      const { dir, task } = repoWithIgnoredDocs()
      const brief = [
        `Read these files:`,
        `- \`${dir}/docs/plans/t/03-plan.md\``,
        `- \`${dir}/docs/plans/t/reviews/verify-change.diff\`: 1 file`,
        `- \`${dir}/build/out.txt\`.`,
        `The repository is \`${dir}\`. Change no file.`,
      ].join("\n")
      const copy = await disposableCheckout(task, "cursor", brief)
      if (typeof copy === "string") throw new Error(copy)
      try {
        expect(readFileSync(join(copy.dir, "docs/plans/t/03-plan.md"), "utf8")).toBe("# plan\n")
        expect(
          readFileSync(join(copy.dir, "docs/plans/t/reviews/verify-change.diff"), "utf8"),
        ).toContain("diff --git")
        // An ignored file the brief names outside the documents folder is copied too.
        expect(readFileSync(join(copy.dir, "build/out.txt"), "utf8")).toBe("built\n")
        expect(readFileSync(join(copy.dir, "src/a.ts"), "utf8")).toBe("export const a = 1\n")
        expect(copy.remap(brief)).toContain(`\`${copy.dir}/docs/plans/t/03-plan.md\``)
        expect(copy.remap(brief)).not.toContain(dir)
      } finally {
        copy.close()
      }
    },
  )

  test.skipIf(process.platform === "win32")(
    "is refused, with the missing paths, when the brief names a file that is not there",
    async () => {
      const { dir, task, runtimeDir } = repoWithIgnoredDocs()
      const refusal = await disposableCheckout(
        task,
        "antigravity",
        `- \`${dir}/docs/plans/t/03-plan.md\`\n- \`${dir}/docs/plans/t/reviews/missing.diff\`.`,
      )
      expect(refusal).toContain("the brief names files that are not there")
      expect(refusal).toContain("docs/plans/t/reviews/missing.diff")
      expect(refusal).toContain("so the review was not run")
      expect(readdirSync(runtimeDir).filter((name) => name.startsWith("rc-"))).toEqual([])
    },
  )

  test("names the paths a brief holds inside the repository, once each and without a sentence's stop", () => {
    expect(
      pathsNamed("see `/r/a/b.md`. And /r/c.diff, then /r-other/x and /r.", "/r").sort(),
    ).toEqual(["a/b.md", "c.diff"])
  })

  test.skipIf(process.platform === "win32")(
    "keeps its store between copies and sweeps the copies of reviews that are long over",
    async () => {
      const { dir, task, runtimeDir } = repoWithIgnoredDocs()
      const old = join(runtimeDir, "rc-deadbeef")
      const recent = join(runtimeDir, "rc-feedface")
      for (const folder of [old, recent]) mkdirSync(folder, { recursive: true })
      const longAgo = new Date(Date.now() - 20 * 60_000)
      utimesSync(old, longAgo, longAgo)
      const first = await disposableCheckout(task, "grok", `The repository is \`${dir}\`.`)
      if (typeof first === "string") throw new Error(first)
      first.close()
      expect(existsSync(old)).toBe(false)
      expect(existsSync(recent)).toBe(true)
      const kept = readFileSync(join(runtimeDir, "review-copy", "index"))
      expect(kept.length).toBeGreaterThan(0)
      const second = await disposableCheckout(task, "grok", `The repository is \`${dir}\`.`)
      if (typeof second === "string") throw new Error(second)
      second.close()
      // No private index is left beside the kept one.
      expect(readdirSync(join(runtimeDir, "review-copy")).sort()).toEqual(["index", "objects"])
    },
  )

  test.skipIf(process.platform === "win32")(
    "has its own time limit and byte cap, each refusing in words",
    async () => {
      const { dir, task } = repoWithIgnoredDocs()
      const brief = `The repository is \`${dir}\`.`
      process.env.QUALITYLAYER_REVIEW_COPY_MS = "1"
      try {
        expect(await disposableCheckout(task, "grok", brief)).toContain(
          "reading the files took longer than 1 s",
        )
      } finally {
        delete process.env.QUALITYLAYER_REVIEW_COPY_MS
      }
      process.env.QUALITYLAYER_REVIEW_COPY_MAX_BYTES = "10"
      try {
        expect(await disposableCheckout(task, "grok", brief)).toContain("it would be over 10 bytes")
      } finally {
        delete process.env.QUALITYLAYER_REVIEW_COPY_MAX_BYTES
      }
      const fine = await disposableCheckout(task, "grok", brief)
      if (typeof fine === "string") throw new Error(fine)
      fine.close()
    },
  )
})

describe("what a review's process is started with", () => {
  const repo = join(root, "env-repo")
  const runtime = join(root, "env-runtime")
  mkdirSync(repo, { recursive: true })
  const task = { repoRoot: repo, runtimeDir: runtime, dir: join(repo, "docs") }
  const printEnv = () =>
    fakeExecutable(
      root,
      "env-printer",
      `process.stdout.write(JSON.stringify({ home: process.env.GROK_HOME ?? null }) + "\\n")`,
    )

  test.skipIf(process.platform === "win32")(
    "carries the agent folders Settings names, and the environment's own variable wins",
    async () => {
      const run = (folders: Record<string, string>) =>
        runReviewer(task, [printEnv()], "brief", 20_000, () => {}, undefined, folders)
      expect(JSON.parse((await run({ GROK_HOME: "/from/settings" })).stdout[0] as string)).toEqual({
        home: "/from/settings",
      })
      process.env.GROK_HOME = "/from/env"
      try {
        expect(
          JSON.parse((await run({ GROK_HOME: "/from/settings" })).stdout[0] as string),
        ).toEqual({ home: "/from/env" })
      } finally {
        delete process.env.GROK_HOME
      }
    },
  )

  test.skipIf(process.platform === "win32")(
    "a brief file that cannot be written fails the call without leaving a copy behind",
    async () => {
      const blocked = join(root, "blocked-runtime")
      writeFileSync(blocked, "a file where the folder should be")
      await expect(
        runReviewer(
          { repoRoot: repo, runtimeDir: blocked, dir: join(repo, "docs") },
          [printEnv(), "--prompt-file"],
          "brief",
          20_000,
          () => {},
          "grok",
        ),
      ).rejects.toThrow()
    },
  )

  test.skipIf(process.platform === "win32")(
    "a stale brief file that is gone by the time it is read does not stop the next review",
    () => {
      const runtimeDir = join(root, "vanishing-runtime")
      mkdirSync(runtimeDir, { recursive: true })
      symlinkSync(
        join(root, "nowhere"),
        join(runtimeDir, "review-brief-00000000-0000-4000-8000-000000000009.md"),
      )
      const delivery = deliverBrief("grok", runtimeDir, "brief")
      delivery.close()
    },
  )
})

describe("the copy is made from the working tree, within one deadline and its caps", () => {
  const git = (cwd: string, ...args: string[]) =>
    Bun.spawnSync(["git", "-c", "user.email=a@example.com", "-c", "user.name=a", ...args], { cwd })
  let n = 0
  function plainRepo(files: Record<string, string> = {}) {
    n += 1
    const dir = join(root, `worktree-copy-${n}`)
    const runtimeDir = join(root, `worktree-copy-runtime-${n}`)
    mkdirSync(join(dir, "src"), { recursive: true })
    mkdirSync(join(dir, "docs/plans/t"), { recursive: true })
    mkdirSync(runtimeDir, { recursive: true })
    writeFileSync(join(dir, "src/a.ts"), "export const a = 1\n")
    writeFileSync(join(dir, "docs/plans/t/03-plan.md"), "# plan\n")
    for (const [path, text] of Object.entries(files)) writeFileSync(join(dir, path), text)
    git(dir, "init", "-q")
    git(dir, "add", ".")
    git(dir, "commit", "-q", "-m", "first")
    return { dir, runtimeDir, task: { repoRoot: dir, runtimeDir, dir: join(dir, "docs/plans/t") } }
  }
  const asText = (copy: Awaited<ReturnType<typeof disposableCheckout>>) => {
    if (typeof copy === "string") throw new Error(copy)
    return copy
  }

  test.skipIf(process.platform === "win32")(
    "holds the working tree's files as they are, written without decrypting, and records the tree id",
    async () => {
      // A filter that would fail every file stands for git-crypt's: the copy never runs it.
      const { dir, task } = plainRepo()
      git(dir, "config", "filter.crypt.smudge", "false")
      git(dir, "config", "filter.crypt.clean", "cat")
      writeFileSync(join(dir, ".gitattributes"), "src/*.ts filter=crypt\n")
      writeFileSync(join(dir, "src/a.ts"), "export const a = 'edited, not committed'\n")
      writeFileSync(join(dir, "src/new.ts"), "export const n = 1\n")
      const copy = asText(await disposableCheckout(task, "cursor", "brief"))
      try {
        expect(readFileSync(join(copy.dir, "src/a.ts"), "utf8")).toBe(
          "export const a = 'edited, not committed'\n",
        )
        expect(readFileSync(join(copy.dir, "src/new.ts"), "utf8")).toBe("export const n = 1\n")
        expect(copy.tree).toMatch(/^[0-9a-f]{40,64}$/)
        // The copy is a copy: writing in it leaves the person's file alone.
        writeFileSync(join(copy.dir, "src/a.ts"), "overwritten\n")
        expect(readFileSync(join(dir, "src/a.ts"), "utf8")).toBe(
          "export const a = 'edited, not committed'\n",
        )
      } finally {
        copy.close()
      }
    },
  )

  test.skipIf(process.platform === "win32")(
    "keeps the executable bit, and leaves out links and files over the size cap",
    async () => {
      const { dir, task } = plainRepo()
      writeFileSync(join(dir, "run.sh"), "#!/bin/sh\n", { mode: 0o755 })
      symlinkSync(join(root, "outside"), join(dir, "link"))
      writeFileSync(join(dir, "big.bin"), Buffer.alloc(3 * 1024 * 1024, "x"))
      const copy = asText(await disposableCheckout(task, "cursor", "brief"))
      try {
        expect(statSync(join(copy.dir, "run.sh")).mode & 0o111).toBeGreaterThan(0)
        expect(existsSync(join(copy.dir, "link"))).toBe(false)
        expect(existsSync(join(copy.dir, "big.bin"))).toBe(false)
      } finally {
        copy.close()
      }
    },
  )

  test.skipIf(process.platform === "win32")(
    "writes what it takes from git's objects with LFS smudging off, so a pointer stays a pointer",
    async () => {
      const { dir, runtimeDir } = plainRepo()
      const seen = join(root, "smudge-seen.txt")
      git(dir, "config", "filter.spy.smudge", `sh -c 'echo "$GIT_LFS_SKIP_SMUDGE" >> ${seen}; cat'`)
      git(dir, "config", "filter.spy.clean", "cat")
      writeFileSync(join(dir, ".gitattributes"), "src/*.ts filter=spy\n")
      git(dir, "add", ".gitattributes")
      const place = { index: join(runtimeDir, "i"), objects: join(runtimeDir, "o") }
      await captureWorktree(dir, place, {})
      const objects = await openObjectStore(dir, place.objects)
      if (objects === null) throw new Error("no store")
      rmSync(join(dir, "src/a.ts"))
      const out = join(runtimeDir, "out")
      mkdirSync(out)
      await writeFiles(dir, out, gitEnv(place.index, objects, true), Date.now() + 60_000)
      expect(readFileSync(seen, "utf8")).toContain("1")
    },
  )

  test.skipIf(process.platform === "win32")(
    "writes a file that is no longer a regular file from git's objects",
    async () => {
      const { dir, runtimeDir } = plainRepo()
      const place = { index: join(runtimeDir, "i"), objects: join(runtimeDir, "o") }
      const taken = await captureWorktree(dir, place, {})
      if (taken?.tree == null) throw new Error("no snapshot")
      const objects = await openObjectStore(dir, place.objects)
      if (objects === null) throw new Error("no store")
      rmSync(join(dir, "src/a.ts"))
      const out = join(runtimeDir, "out")
      mkdirSync(out)
      await writeFiles(dir, out, gitEnv(place.index, objects, true), Date.now() + 60_000)
      expect(readFileSync(join(out, "src/a.ts"), "utf8")).toBe("export const a = 1\n")
      expect(readFileSync(join(out, "docs/plans/t/03-plan.md"), "utf8")).toBe("# plan\n")
    },
  )

  test.skipIf(process.platform === "win32")(
    "copies the task's Markdown, not its evidence, and refuses a folder of documents past its caps",
    async () => {
      // The documents folder is ignored by git, as it is in many repositories.
      const { dir, task } = plainRepo({ ".gitignore": "docs/plans/\n" })
      const docs = join(dir, "docs/plans/t")
      mkdirSync(join(docs, "evidence/deep/deeper"), { recursive: true })
      mkdirSync(join(docs, "reviews"), { recursive: true })
      writeFileSync(join(docs, "evidence/shot.png"), Buffer.alloc(1024 * 1024))
      writeFileSync(join(docs, "evidence/notes.md"), "evidence notes\n")
      writeFileSync(join(docs, "evidence/deep/deeper/note.md"), "too deep\n")
      writeFileSync(join(docs, "reviews/verify.md"), "# review\n")
      const copy = asText(await disposableCheckout(task, "cursor", "brief"))
      try {
        const there = (path: string) => existsSync(join(copy.dir, "docs/plans/t", path))
        expect(there("03-plan.md")).toBe(true)
        expect(there("reviews/verify.md")).toBe(true)
        expect(there("evidence/notes.md")).toBe(true)
        expect(there("evidence/shot.png")).toBe(false)
        expect(there("evidence/deep/deeper/note.md")).toBe(false)
      } finally {
        copy.close()
      }
      for (let index = 0; index < 501; index++) writeFileSync(join(docs, `n${index}.md`), "x")
      const refused = await disposableCheckout(task, "cursor", "brief")
      expect(refused).toContain("the documents are over 500 files or 16 MB")
      for (let index = 0; index < 501; index++) rmSync(join(docs, `n${index}.md`))
      writeFileSync(join(docs, "huge.md"), Buffer.alloc(17 * 1024 * 1024, "x"))
      expect(await disposableCheckout(task, "cursor", "brief")).toContain("over 500 files or 16 MB")
    },
  )

  test.skipIf(process.platform === "win32")(
    "skips a named path that does not exist or has a space, unless it is the task's own document",
    async () => {
      const { dir, task } = plainRepo()
      writeFileSync(join(dir, "my file.md"), "spaced\n")
      const brief = [
        `- \`${dir}/src/not-written-yet.ts\` (a new file the question is about)`,
        `- \`${dir}/my file.md\``,
        `- \`${dir}/docs/plans/t/03-plan.md\``,
      ].join("\n")
      const copy = asText(await disposableCheckout(task, "cursor", brief))
      copy.close()
      const refused = await disposableCheckout(
        task,
        "cursor",
        `${brief}\n- \`${dir}/docs/plans/t/reviews/verify-change.diff\``,
      )
      expect(refused).toContain("docs/plans/t/reviews/verify-change.diff")
      expect(refused).not.toContain("not-written-yet")
      expect(pathsNamed(`- \`${dir}/my file.md\``, dir)).toEqual(["my"])
    },
  )

  test.skipIf(process.platform === "win32")(
    "gives the whole copy one deadline, which the gate's wait adds to the reviewer's hard stop",
    async () => {
      const { task } = plainRepo()
      process.env.QUALITYLAYER_REVIEW_COPY_MS = "1"
      try {
        expect(await disposableCheckout(task, "grok", "brief")).toContain(
          "reading the files took longer than 1 s",
        )
      } finally {
        delete process.env.QUALITYLAYER_REVIEW_COPY_MS
      }
      const mem = memCtx({ env: { QUALITYLAYER_REVIEW_TIMEOUT_MS: "1000" } })
      const waited = async (by: string) => {
        const gate = { runtimeDir: `/runtime/${by}` }
        await mem.ctx.fs.mkdir(gate.runtimeDir)
        await mem.ctx.fs.writeFile(
          join(gate.runtimeDir, "review-verify.json"),
          JSON.stringify({
            point: "verify",
            by,
            name: by,
            model: "m",
            state: "running",
            started: mem.ctx.clock.now(),
            pid: process.pid,
          }),
        )
        const began = mem.ctx.clock.now()
        await waitForReview(mem.ctx, gate as never, "verify")
        return mem.ctx.clock.now() - began
      }
      const codex = await waited("codex")
      const cursor = await waited("cursor")
      expect(codex).toBeGreaterThanOrEqual(61_000)
      expect(codex).toBeLessThan(62_000)
      expect(cursor - codex).toBeGreaterThanOrEqual(copyMs() - 500)
    },
  )
})

describe("Copilot's review", () => {
  const stream = lines("copilot/print-stream-review.jsonl")
  const REVIEW_ARGS = [
    "--output-format",
    "json",
    "--no-ask-user",
    "--disable-builtin-mcps",
    "--allow-all-tools",
    "--no-auto-update",
    "--available-tools",
    "view",
    "grep",
    "glob",
  ]

  test("it is a reviewer with enforced read-only tools, and its brief is the value of -p", () => {
    expect(isNativeAgent("copilot")).toBe(true)
    expect(readOnlyEnforced("copilot")).toBe(true)
    expect(allowedToolsOf("copilot")).toEqual(["view", "grep", "glob"])
  })

  test("the command line: the three read tools, never asking, the model and effort after them", () => {
    expect(reviewCommand("copilot", "/bin/copilot", "claude-opus-5.5", "/repo", "/out")).toEqual([
      "/bin/copilot",
      ...REVIEW_ARGS,
      "--model",
      "claude-opus-5.5",
      "--reasoning-effort",
      "high",
    ])
    const command = reviewCommand("copilot", "/bin/copilot", "auto", "/repo", "/out", [
      "/shots/a.png",
    ])
    expect(command.slice(-2)).toEqual(["--add-dir", "/shots"])
    expect(bypassArgsIn("copilot", command)).toEqual([])
    expect(command).not.toContain("--allow-all")
    expect(command).not.toContain("--yolo")
  })

  test("the brief and the note follow as -p's value, never as a bare word after the tool list", () => {
    const delivery = deliverBrief("copilot", "/runtime", "THE BRIEF")
    expect(delivery.stdin).toBe("")
    expect(delivery.args[0]).toBe("-p")
    expect(delivery.args).toHaveLength(2)
    expect(delivery.args[1]).toStartWith("THE BRIEF\n\n")
    expect(delivery.args[1]).toContain("view, grep and glob")
    const whole = [
      ...reviewCommand("copilot", "/bin/copilot", "auto", "/repo", "/out"),
      ...delivery.args,
    ]
    // Every word after --available-tools up to the next flag is a tool name; the brief is not one.
    const tools = whole.slice(whole.indexOf("--available-tools") + 1)
    expect(
      tools.slice(
        0,
        tools.findIndex((word) => word.startsWith("-")),
      ),
    ).toEqual(["view", "grep", "glob"])
    expect(whole.at(-2)).toBe("-p")
    delivery.close()
  })

  test("a tool start is a status line; the final answer is the answer, and only a finished run has one", () => {
    const progress = stream.map((row) => progressOf("copilot", row)).filter(Boolean)
    expect(progress).toEqual(["view README.md", "view x.txt"])
    expect(answerOf("copilot", stream)).toStartWith("`README.md` contains `# probe`.")
    // No result line: the run did not end, so no verdict is read from it.
    expect(answerOf("copilot", stream.slice(0, -1))).toBe("")
    const failed = stream.map((row) =>
      row.includes('"type":"result"') || row.includes('"type": "result"')
        ? row.replace(/"exitCode":\s*0/, '"exitCode": 1')
        : row,
    )
    expect(answerOf("copilot", failed)).toBe("")
    expect(answerOf("copilot", ["not json", "{}", "[]"])).toBe("")
  })

  test("a message without a phase and without tool requests answers when none says final", () => {
    const message = (data: object) => JSON.stringify({ type: "assistant.message", data })
    const rows = [
      message({ content: "looking", toolRequests: [{ toolCallId: "c", name: "view" }] }),
      message({ content: "APPROVE", toolRequests: [] }),
      '{"type":"result","exitCode":0}',
    ]
    expect(answerOf("copilot", rows)).toBe("APPROVE")
  })

  test("the recorded read-only run uses only read tools, so the guard lets every line pass", () => {
    expect(breaks("copilot", stream)).toBeNull()
  })

  test("the guard stops any tool but the three, and names it", () => {
    const start = (toolName: string, args: object = {}) =>
      JSON.stringify({ type: "tool.execution_start", data: { toolName, arguments: args } })
    expect(breaks("copilot", [start("bash", { command: "rm -rf x" })])).toBe(
      "used the bash tool on rm -rf x",
    )
    expect(breaks("copilot", [start("edit", { path: "/work/a.ts" })])).toBe(
      "used the edit tool on a.ts",
    )
    expect(breaks("copilot", [start("github-mcp-server-get_issue")])).toBe(
      "used the github-mcp-server-get_issue tool",
    )
    expect(breaks("copilot", [start("view"), start("grep"), start("glob")])).toBeNull()
    // Copilot runs its grep as `rg`, and records its intent with a tool that changes nothing.
    expect(breaks("copilot", [start("rg"), start("report_intent")])).toBeNull()
  })

  test("a review's usage is the run's last checkpoint, with cached tokens apart from the input", async () => {
    const mem = memCtx({ env: { HOME: "/fake-home/u" } })
    const task = { runtimeDir: "/runtime/costs" }
    const checkpoint = (input: number) =>
      JSON.stringify({
        type: "session.usage_checkpoint",
        data: {
          accountingSnapshot: {
            modelMetrics: {
              "gpt-6-luna": {
                usage: {
                  inputTokens: input,
                  outputTokens: 579,
                  cacheReadTokens: 7691,
                  cacheWriteTokens: 4345,
                },
              },
            },
          },
        },
      })
    await recordReviewCost(
      mem.ctx,
      task,
      { point: "verify", by: "copilot", name: "Copilot", model: "m", started: 1, ended: 2 },
      [checkpoint(100), ...stream].join("\n"),
    )
    const [row] = await readReviewCosts(mem.ctx, task)
    expect(row).toMatchObject({ by: "copilot", missing: false, finalized: true })
    expect(row?.calls).toEqual([
      {
        at: 2,
        model: "gpt-6-luna",
        tokens: { input: 9, output: 579, cacheRead: 7691, cacheWrite5m: 4345, cacheWrite1h: 0 },
      },
    ])
    // A stream without a checkpoint is a review missing its usage.
    await recordReviewCost(
      mem.ctx,
      { runtimeDir: "/runtime/none" },
      { point: "verify", by: "copilot", name: "Copilot", model: "m", started: 1, ended: 2 },
      stream.filter((row) => !row.includes("usage_checkpoint")).join("\n"),
    )
    const [none] = await readReviewCosts(mem.ctx, { runtimeDir: "/runtime/none" })
    expect(none).toMatchObject({ missing: true })
  })

  test("the reviewer starts as itself: no Copilot identity of the session that asked", () => {
    for (const name of [
      "COPILOT_CLI",
      "COPILOT_CLI_BINARY_VERSION",
      "COPILOT_AGENT_SESSION_ID",
      "COPILOT_HOOK_DIR",
      "COPILOT_PROJECT_DIR",
    ])
      process.env[name] = "1"
    process.env.COPILOT_HOME = "/kept/copilot-home"
    try {
      const env = reviewerEnv("copilot")
      expect(env.COPILOT_CLI).toBeUndefined()
      expect(env.COPILOT_CLI_BINARY_VERSION).toBeUndefined()
      expect(env.COPILOT_AGENT_SESSION_ID).toBeUndefined()
      expect(env.COPILOT_HOOK_DIR).toBeUndefined()
      expect(env.COPILOT_PROJECT_DIR).toBeUndefined()
      expect(env.COPILOT_HOME).toBe("/kept/copilot-home")
      expect(env.QUALITYLAYER_REVIEW_READ_ONLY).toBe("1")
    } finally {
      for (const name of [
        "COPILOT_CLI",
        "COPILOT_CLI_BINARY_VERSION",
        "COPILOT_AGENT_SESSION_ID",
        "COPILOT_HOOK_DIR",
        "COPILOT_PROJECT_DIR",
        "COPILOT_HOME",
      ])
        delete process.env[name]
    }
  })

  test.skipIf(process.platform === "win32")(
    "a fixture binary gets the brief as -p in the person's own tree, and its answer is read",
    async () => {
      const repo = join(root, "copilot-repo")
      const runtime = join(root, "copilot-runtime")
      mkdirSync(repo, { recursive: true })
      gitRepo(repo)
      const seenFile = join(root, "copilot-seen.json")
      process.env.FAKE_SEEN = seenFile
      const binary = fakeExecutable(
        root,
        "copilot-recorder",
        `import { readFileSync, writeFileSync } from "node:fs"
writeFileSync(process.env.FAKE_SEEN, JSON.stringify({
  argv: process.argv.slice(2), stdin: await Bun.stdin.text(), cwd: process.cwd(),
  home: process.env.COPILOT_CLI ?? null, readOnly: process.env.QUALITYLAYER_REVIEW_READ_ONLY ?? null,
}))
process.stdout.write(readFileSync(${JSON.stringify(join(FIXTURES, "copilot/print-stream-review.jsonl"))}, "utf8"))`,
      )
      process.env.COPILOT_CLI = "1"
      const shown: string[] = []
      try {
        const outcome = await runReviewer(
          { repoRoot: repo, runtimeDir: runtime, dir: join(repo, "docs/plans/t") },
          reviewCommand("copilot", binary, "auto", repo, join(root, "out")),
          "THE BRIEF",
          20_000,
          (line) => shown.push(line),
          "copilot",
        )
        expect(outcome.code).toBe(0)
        expect(outcome.broke).toBeUndefined()
        expect(answerOf("copilot", outcome.stdout)).toContain("README.md")
        const seen = JSON.parse(readFileSync(seenFile, "utf8"))
        expect(seen.stdin).toBe("")
        expect(seen.argv.at(-2)).toBe("-p")
        expect(seen.argv.at(-1)).toStartWith("THE BRIEF")
        expect(seen.cwd).toBe(repo)
        expect(seen.home).toBeNull()
        expect(seen.readOnly).toBe("1")
      } finally {
        delete process.env.COPILOT_CLI
      }
    },
  )

  test.skipIf(process.platform === "win32")(
    "installed, it is offered for a review, and the automatic choice may pick it",
    async () => {
      const mem = memCtx({
        env: {
          HOME: "/fake-home/u",
          PATH: join(root, "empty-path"),
          [BINARY_VARIABLES.copilot]: fakeExecutable(root, "fixture-copilot", ""),
        },
      })
      mem.ctx.home = "/fake-home/u/.qualitylayer"
      mem.fs.dirs.add("/fake-home/u/.copilot")
      expect(await installedAgents(mem.ctx)).toEqual(["copilot"])
      expect(pickReviewer("claude-code", "auto", ["claude-code", "copilot"])?.agent).toBe("copilot")
      // Copilot's own `auto` has no known maker, so a Claude model on it is the other family only by name.
      expect(
        pickReviewer("claude-code", "auto", ["claude-code", "copilot"], {
          model: "opus",
          models: { copilot: "gpt-6.1-sol" },
        })?.sameFamily,
      ).toBe(false)
    },
  )
})
