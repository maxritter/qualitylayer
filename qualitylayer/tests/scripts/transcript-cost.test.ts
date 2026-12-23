import { describe, expect, test } from "bun:test"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  claudeUsage,
  codexRollout,
  collect,
  costOf,
  parseArgs,
  priceOf,
  summarize,
} from "../../scripts/transcript-cost.ts"

const FIXTURES = join(import.meta.dir, "..", "fixtures", "transcripts")

function isolatedCodexGate(layout: "current" | "legacy" | "explicit" = "current") {
  const root = mkdtempSync(join(tmpdir(), "ql-profile-cost-"))
  const logs = join(root, "logs")
  const config = join(
    root,
    layout === "legacy" ? "codex-home" : layout === "explicit" ? "owned-profile" : "home/.codex",
  )
  const sessions = join(config, "sessions")
  const foreign = join(root, "outside-gate")
  mkdirSync(logs, { recursive: true })
  mkdirSync(sessions, { recursive: true })
  mkdirSync(join(foreign, "sessions"), { recursive: true })
  const id = "019caabb-1234-7890-abcd-0123456789ab"
  const child = "019caabb-1234-7890-abcd-111111111111"
  const rollout = readFileSync(join(FIXTURES, "codex-rollout.jsonl"), "utf8").replaceAll(
    "thread-parent",
    id,
  )
  writeFileSync(join(logs, "plan-1.jsonl"), JSON.stringify({ thread_id: id }))
  if (layout !== "legacy")
    writeFileSync(join(logs, "native-profile.json"), JSON.stringify({ agent: "codex", config }))
  const cli = (targets: string[] = []) => {
    const result = Bun.spawnSync(
      [
        process.execPath,
        join(import.meta.dir, "../../scripts/transcript-cost.ts"),
        "--gate",
        logs,
        ...targets,
        "--json",
      ],
      {
        env: {
          PATH: process.env.PATH ?? "",
          HOME: join(root, "empty-personal-home"),
          CODEX_HOME: foreign,
        },
      },
    )
    expect(result.exitCode, result.stderr.toString()).toBe(0)
    return JSON.parse(result.stdout.toString())
  }
  return { root, logs, config, sessions, foreign, id, child, rollout, cli }
}

describe("transcript-cost", () => {
  test("a qualified current Codex profile counts its lead and helper once across repeated stream IDs and targets", () => {
    const f = isolatedCodexGate()
    try {
      writeFileSync(join(f.sessions, "rollout-parent.jsonl"), f.rollout)
      writeFileSync(join(f.sessions, "rollout-parent-copy.jsonl"), f.rollout)
      writeFileSync(
        join(f.sessions, "rollout-child.jsonl"),
        f.rollout
          .replaceAll(f.id, f.child)
          .replace(
            '"source":"exec"',
            JSON.stringify("source") +
              ":" +
              JSON.stringify({ subagent: { thread_spawn: { parent_thread_id: f.id } } }),
          ),
      )
      writeFileSync(join(f.logs, "continue-here.jsonl"), JSON.stringify({ thread_id: f.id }))
      const result = f.cli()
      expect(result.units.map((unit: { id: string }) => unit.id)).toEqual([f.id, f.child])
      expect(result.sessions.calls).toBe(2)
      expect(result.helpers.calls).toBe(2)
      expect(result.total.tokens).toEqual({
        input: 2400,
        output: 160,
        cacheRead: 1800,
        cacheWrite5m: 0,
        cacheWrite1h: 0,
      })
      expect(f.cli([f.sessions])).toEqual(result)
      expect(f.cli([f.id])).toEqual(result)
    } finally {
      rmSync(f.root, { recursive: true, force: true })
    }
  })

  test("an explicitly recorded Codex profile is accepted only within its owned gate", () => {
    const f = isolatedCodexGate("explicit")
    try {
      writeFileSync(join(f.sessions, "rollout-parent.jsonl"), f.rollout)
      expect(f.cli().total.calls).toBe(2)
    } finally {
      rmSync(f.root, { recursive: true, force: true })
    }
  })

  test("missing qualified usage stays unknown instead of using the donor or personal home", () => {
    const f = isolatedCodexGate()
    try {
      writeFileSync(join(f.foreign, "sessions", "rollout-donor.jsonl"), f.rollout)
      const result = f.cli()
      expect(result.usd).toBeNull()
      expect(result.total.calls).toBe(0)
      expect(result.units.every((unit: { missing?: boolean }) => unit.missing)).toBe(true)
    } finally {
      rmSync(f.root, { recursive: true, force: true })
    }
  })

  test("out-of-root profile metadata cannot authorize donor usage", () => {
    const f = isolatedCodexGate("explicit")
    try {
      writeFileSync(join(f.foreign, "sessions", "rollout-donor.jsonl"), f.rollout)
      writeFileSync(
        join(f.logs, "native-profile.json"),
        JSON.stringify({ agent: "codex", config: f.foreign }),
      )
      // A sibling directory is outside the gate even when its lexical prefix matches it.
      const outside = `${f.root}-outside`
      mkdirSync(join(outside, "sessions"), { recursive: true })
      try {
        writeFileSync(join(outside, "sessions", "rollout-external.jsonl"), f.rollout)
        writeFileSync(
          join(f.logs, "native-profile.json"),
          JSON.stringify({ agent: "codex", config: outside }),
        )
        const result = f.cli()
        expect(result.total.calls).toBe(0)
        expect(result.usd).toBeNull()
        const explicit = Bun.spawnSync(
          [
            process.execPath,
            join(import.meta.dir, "../../scripts/transcript-cost.ts"),
            "--gate",
            f.logs,
            outside,
            "--json",
          ],
          {
            env: {
              PATH: process.env.PATH ?? "",
              HOME: join(f.root, "empty-personal-home"),
              CODEX_HOME: f.foreign,
            },
          },
        )
        expect(explicit.exitCode).not.toBe(0)
        expect(explicit.stderr.toString()).toContain("outside its owned root")
      } finally {
        rmSync(outside, { recursive: true, force: true })
      }
    } finally {
      rmSync(f.root, { recursive: true, force: true })
    }
  })

  test("an owned transcript directory cannot follow a symlink into foreign usage", () => {
    const f = isolatedCodexGate("legacy")
    const outside = `${f.root}-outside`
    mkdirSync(outside)
    try {
      writeFileSync(join(outside, "rollout-external.jsonl"), f.rollout)
      symlinkSync(
        outside,
        join(f.sessions, "escape"),
        process.platform === "win32" ? "junction" : "dir",
      )
      const result = f.cli()
      expect(result.total.calls).toBe(0)
      expect(result.usd).toBeNull()
      expect(f.cli([f.sessions]).usd).toBeNull()
    } finally {
      rmSync(f.root, { recursive: true, force: true })
      rmSync(outside, { recursive: true, force: true })
    }
  })

  test("a missing lead keeps known helper usage but cannot price incomplete gate coverage", () => {
    const f = isolatedCodexGate()
    try {
      writeFileSync(
        join(f.sessions, "rollout-child.jsonl"),
        f.rollout
          .replaceAll(f.id, f.child)
          .replace(
            '"source":"exec"',
            JSON.stringify("source") +
              ":" +
              JSON.stringify({ subagent: { thread_spawn: { parent_thread_id: f.id } } }),
          ),
      )
      const result = f.cli()
      expect(result.helpers.calls).toBe(2)
      expect(result.sessions.calls).toBe(0)
      expect(result.usd).toBeNull()
      expect(result.units.find((unit: { id: string }) => unit.id === f.id)?.missing).toBe(true)
    } finally {
      rmSync(f.root, { recursive: true, force: true })
    }
  })

  test("an App Claude gate includes private sessions and helpers once without stream ids", () => {
    const root = mkdtempSync(join(tmpdir(), "ql-app-claude-cost-"))
    try {
      const logs = join(root, "logs")
      const projects = join(root, "home", ".claude", "projects", "fixture")
      const id = "019caabb-1234-7890-abcd-0123456789ab"
      mkdirSync(logs, { recursive: true })
      mkdirSync(join(root, "state", "runs", "app"), { recursive: true })
      writeFileSync(join(root, "state", "runs", "app", "run.json"), "{}")
      mkdirSync(join(projects, id, "subagents"), { recursive: true })
      writeFileSync(join(logs, "plan-1.jsonl"), "{}\n")
      writeFileSync(
        join(projects, `${id}.jsonl`),
        readFileSync(join(FIXTURES, "claude", "s1.jsonl")),
      )
      writeFileSync(
        join(projects, id, "subagents", "agent-a1.jsonl"),
        readFileSync(join(FIXTURES, "claude", "s1", "subagents", "agent-a1.jsonl")),
      )
      const summary = summarize(collect([], logs))
      expect(summary.sessions.calls).toBe(2)
      expect(summary.helpers.calls).toBe(1)
      expect(summary.total.tokens.output).toBe(1300)
      expect(summary.usd).toBeGreaterThan(0)
      writeFileSync(join(logs, "plan-1.jsonl"), JSON.stringify({ session_id: id }))
      expect(summarize(collect([projects], logs))).toEqual(summary)
      const cli = Bun.spawnSync(
        [
          process.execPath,
          join(import.meta.dir, "../../scripts/transcript-cost.ts"),
          "--gate",
          logs,
          "--json",
        ],
        { env: { PATH: process.env.PATH ?? "", HOME: root } },
      )
      expect(cli.exitCode).toBe(0)
      expect(JSON.parse(cli.stdout.toString()).total.calls).toBe(3)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("an App Codex gate includes unlogged private sessions and keeps unknown helper prices", () => {
    const root = mkdtempSync(join(tmpdir(), "ql-app-codex-cost-"))
    try {
      const logs = join(root, "logs")
      const sessions = join(root, "codex-home", "sessions")
      mkdirSync(logs, { recursive: true })
      mkdirSync(join(root, "state", "runs", "app"), { recursive: true })
      writeFileSync(join(root, "state", "runs", "app", "run.json"), "{}")
      mkdirSync(sessions, { recursive: true })
      const parent = readFileSync(join(FIXTURES, "codex-rollout.jsonl"), "utf8")
      writeFileSync(join(sessions, "rollout-parent.jsonl"), parent)
      writeFileSync(
        join(sessions, "rollout-app.jsonl"),
        parent.replaceAll("thread-parent", "app-session"),
      )
      writeFileSync(
        join(sessions, "rollout-helper.jsonl"),
        parent
          .replaceAll("thread-parent", "app-helper")
          .replace(
            '"source":"exec"',
            '"source":{"subagent":{"thread_spawn":{"parent_thread_id":"app-session"}}}',
          )
          .replaceAll("gpt-6.1-sol", "unknown-helper-model"),
      )
      const units = collect([sessions], logs)
      expect(units).toHaveLength(3)
      const summary = summarize(units)
      expect(summary.sessions.calls).toBe(4)
      expect(summary.helpers.calls).toBe(2)
      expect(summary.total.tokens.output).toBe(240)
      expect(summary.usd).toBeNull()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a gate with no readable transcripts has an unknown total instead of a free run", () => {
    const root = mkdtempSync(join(tmpdir(), "ql-empty-gate-cost-"))
    try {
      expect(summarize(collect([], root)).usd).toBeNull()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("an App gate refused before its first prompt can report unknown cost without transcript folders", () => {
    const root = mkdtempSync(join(tmpdir(), "ql-app-refused-cost-"))
    try {
      const logs = join(root, "logs")
      mkdirSync(logs)
      mkdirSync(join(root, "codex-home"))
      const run = join(root, "state", "runs", "failed-start")
      mkdirSync(run, { recursive: true })
      writeFileSync(
        join(run, "run.json"),
        JSON.stringify({ agent: "codex", status: "failed", startPhase: "validated" }),
      )
      const summary = summarize(collect([], logs))
      expect(summary.usd).toBeNull()
      expect(summary.total.calls).toBe(0)
      expect(existsSync(join(root, "codex-home", "sessions"))).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a kept gate counts its isolated Codex transcripts and their children", () => {
    const root = mkdtempSync(join(tmpdir(), "ql-gate-cost-"))
    try {
      const logs = join(root, "logs")
      const sessions = join(root, "codex-home", "sessions")
      mkdirSync(logs, { recursive: true })
      mkdirSync(sessions, { recursive: true })
      const id = "019caabb-1234-7890-abcd-0123456789ab"
      writeFileSync(join(logs, "plan-1.jsonl"), JSON.stringify({ thread_id: id }))
      const rollout = readFileSync(join(FIXTURES, "codex-rollout.jsonl"), "utf8").replaceAll(
        "thread-parent",
        id,
      )
      writeFileSync(join(sessions, "rollout-parent.jsonl"), rollout)
      const child = "019caabb-1234-7890-abcd-111111111111"
      writeFileSync(
        join(sessions, "rollout-child.jsonl"),
        rollout
          .replaceAll(id, child)
          .replace(
            '"source":"exec"',
            JSON.stringify("source") +
              ":" +
              JSON.stringify({ subagent: { thread_spawn: { parent_thread_id: id } } }),
          )
          // A forked helper repeats its parent's header after its own.
          .replace("\n", `\n${rollout.split("\n", 1)[0]}\n`),
      )
      writeFileSync(
        join(sessions, "rollout-unrelated.jsonl"),
        rollout.replaceAll(id, "019caabb-1234-7890-abcd-000000000000"),
      )
      const units = collect([], logs)
      expect(units.map((unit) => unit.id)).toEqual([id, child])
      expect(summarize(units).total.tokens.output).toBe(160)
      const cli = Bun.spawnSync(
        [
          process.execPath,
          join(import.meta.dir, "../../scripts/transcript-cost.ts"),
          "--gate",
          logs,
          "--json",
        ],
        {
          env: {
            PATH: process.env.PATH ?? "",
            HOME: root,
            CODEX_HOME: join(root, "unrelated-home"),
          },
        },
      )
      expect(cli.exitCode).toBe(0)
      expect(JSON.parse(cli.stdout.toString()).total.tokens.output).toBe(160)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
  test("a Claude Code message written as several lines counts once, with its final usage", () => {
    const usage = claudeUsage(readFileSync(join(FIXTURES, "claude", "s1.jsonl"), "utf8"))
    expect(usage.calls).toBe(2)
    expect(usage.tokens).toEqual({
      input: 12,
      output: 300,
      cacheRead: 1000,
      cacheWrite5m: 1000,
      cacheWrite1h: 500,
    })
    expect(usage.first).toBe(Date.parse("2026-10-03T10:00:04.000Z"))
    expect(usage.last).toBe(Date.parse("2026-10-03T10:00:17.000Z"))
    // 4 s and 2 s waiting on the model, 10 s on the tool between them.
    expect(usage.modelMs).toBe(6000)
    expect(usage.toolMs).toBe(10_000)
  })

  test("a session's subagents are read with their labels, and a message already counted is skipped", () => {
    const units = collect([join(FIXTURES, "claude")], null)
    expect(units.map((u) => [u.id, u.label, u.parent])).toEqual([
      ["s1", null, null],
      ["agent-a1", "Slice 1 helper", "s1"],
    ])
    const helper = units[1]?.usage
    expect(helper?.calls).toBe(1)
    expect(Object.keys(helper?.byModel ?? {})).toEqual(["claude-sonnet-5-5"])
    const summary = summarize(units)
    expect(summary.sessions.calls).toBe(2)
    expect(summary.helpers.calls).toBe(1)
    expect(summary.wallMs).toBe(13_000)
  })

  test("list prices: input, output, cache reads and both cache writes", () => {
    // Opus: 12×4 + 300×20 + 1000×0.2 + 1000×5 (5 min) + 500×8 (1 h), per million.
    const usage = claudeUsage(readFileSync(join(FIXTURES, "claude", "s1.jsonl"), "utf8"))
    expect(costOf(usage)).toBeCloseTo(0.015248, 9)
    expect(
      priceOf("claude-sonnet-5-5", {
        input: 100,
        output: 1000,
        cacheRead: 2000,
        cacheWrite5m: 0,
        cacheWrite1h: 0,
      }),
    ).toBeCloseTo(0.0104, 9) // Sonnet 5.5: 100×2 + 1000×10 + 2000×0.1, per million.
  })

  test("a Codex rollout uses cumulative totals, cached input split out and verified list prices", () => {
    const rollout = codexRollout(readFileSync(join(FIXTURES, "codex-rollout.jsonl"), "utf8"))
    expect(rollout.id).toBe("thread-parent")
    expect(rollout.parent).toBeNull()
    expect(rollout.usage.calls).toBe(2)
    expect(rollout.usage.tokens).toEqual({
      input: 1200,
      output: 80,
      cacheRead: 900,
      cacheWrite5m: 0,
      cacheWrite1h: 0,
    })
    expect(rollout.usage.modelMs).toBe(4000)
    expect(rollout.usage.toolMs).toBe(2000)
    expect(costOf(rollout.usage)).toBeCloseTo(0.00329, 10)
  })

  test("the report sums request prices instead of treating cumulative usage as a long prompt", () => {
    const row = (type: string, payload: unknown) => JSON.stringify({ type, payload })
    const usage = (input: number, cache: number, output: number, prompt: number) =>
      row("event_msg", {
        type: "token_count",
        info: {
          total_token_usage: {
            input_tokens: input,
            cached_input_tokens: cache,
            output_tokens: output,
          },
          last_token_usage: { input_tokens: prompt },
        },
      })
    const rollout = codexRollout(
      [
        row("session_meta", { id: "priced" }),
        row("turn_context", { model: "gpt-6.1-sol", service_tier: "priority" }),
        usage(150_000, 140_000, 100, 150_000),
        row("turn_context", { model: "gpt-6.1-sol" }),
        usage(290_000, 270_000, 300, 140_000),
      ].join("\n"),
    )
    expect(costOf(rollout.usage)).toBeCloseTo(0.105, 10)
    const summary = summarize([
      { agent: "codex", id: "priced", parent: null, label: null, usage: rollout.usage },
    ])
    expect(summary.usd).toBeCloseTo(0.105, 10)
    expect(costOf(summary.sessions)).toBeCloseTo(0.105, 10)
    expect(summary.total.tokens.input + summary.total.tokens.cacheRead).toBe(290_000)
  })

  test("without --gate every positional is a target; with it, the value after it is not", () => {
    expect(parseArgs(["s1", "folder", "--json"])).toEqual({
      json: true,
      gate: null,
      targets: ["s1", "folder"],
    })
    expect(parseArgs(["--gate", "logs", "extra"])).toEqual({
      json: false,
      gate: "logs",
      targets: ["extra"],
    })
  })

  test("a missing transcript is no usage, not a crash", () => {
    expect(claudeUsage("").calls).toBe(0)
    expect(collect([join(FIXTURES, "nowhere")], null)).toEqual([])
  })

  test("a directory of Codex rollouts keeps their agent and usage", () => {
    const units = collect([FIXTURES], null)
    const codex = units.find((unit) => unit.agent === "codex" && unit.id === "thread-parent")
    expect(codex?.usage.calls).toBeGreaterThan(0)
    expect(codex?.usage.tokens.output).toBeGreaterThan(0)
    expect(
      units.filter((unit) => unit.agent === "codex" && unit.id === "thread-parent"),
    ).toHaveLength(1)
  })
})

describe("session records of Grok, Antigravity and Copilot", () => {
  test("a Copilot record given by path is read with the usage count's parser", () => {
    const base = mkdtempSync(join(tmpdir(), "ql-tc-copilot-"))
    try {
      const file = join(base, "44444444-2222-4333-8444-555555555555", "events.jsonl")
      mkdirSync(join(base, "44444444-2222-4333-8444-555555555555"))
      writeFileSync(
        file,
        readFileSync(
          join(import.meta.dir, "..", "fixtures", "agents", "copilot", "events-prompt.jsonl"),
          "utf8",
        ),
      )
      const units = collect([file], null)
      expect(units).toHaveLength(1)
      expect(units[0]?.agent).toBe("copilot")
      expect(units[0]?.usage.calls).toBeGreaterThan(0)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})
