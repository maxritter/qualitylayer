// The agents of a scheduled background round, for real: whether each installed one is closed in, works a
// small stage through its commands, ends with everything it started, and carries a whole round. Costs four
// to six small model calls an agent and reaches nothing but its model. The agents use the person's sign-ins; everything else
// is a temporary folder.
//
//   bun run tests/release/round-agents.ts [claude-code] [codex] [antigravity]

import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { RoundFolders } from "../../src/core/factory-runtime/round-contract.ts"
import { openMailbox } from "../../src/core/factory-runtime/round-mailbox.ts"
import { type RoundAgent, roundParts } from "../../src/core/factory-runtime/round-parts.ts"
import { realCtx } from "../../src/ctx.ts"
import { wholeRound } from "./whole-round.ts"

const MODELS: Record<RoundAgent, string> = {
  "claude-code": "haiku",
  codex: "gpt-6-luna",
  antigravity: "gemini-4-neon-low",
}
// The round's own process is this program, started as the scheduler starts it.
process.argv[1] = join(import.meta.dir, "../../src/main.ts")
process.env.BUN_OPTIONS = "--conditions=engine"
const all = Object.keys(MODELS) as RoundAgent[]
const named = all.filter((agent) => process.argv.includes(agent))

const root = realpathSync(mkdtempSync(join(tmpdir(), "ql-round-release-")))
const checkoutRoot = join(root, "checkout")
mkdirSync(checkoutRoot)
const ctx = realCtx({
  cwd: checkoutRoot,
  env: { ...process.env, QUALITYLAYER_HOME: join(root, "home"), QUALITYLAYER_NO_BROWSER: "1" },
})
let failed = 0
const says = (agent: RoundAgent, what: string, ok: boolean, more = "") => {
  if (!ok) failed++
  console.log(`${ok ? "ok    " : "FAILED"} ${agent}: ${what}${more && ` (${more})`}`)
}

let stages = 0
/** One stage with the round's commands open, and what it asked for. */
async function stage(agent: RoundAgent, prompt: (command: string) => string, timeoutMs: number) {
  const beside = join(root, String(++stages))
  const own = join(beside, "agent")
  const folders: RoundFolders = {
    agent: own,
    requests: join(own, "requests"),
    answers: join(beside, "answers"),
    tmp: join(own, "tmp"),
  }
  for (const dir of [folders.requests, folders.answers, folders.tmp])
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  const asked: unknown[] = []
  const mailbox = await openMailbox(folders, async (request) => {
    asked.push(request)
    return { ok: true, text: "Pull request 7: the word is heron." }
  })
  const answer = await roundParts.agent(ctx, {
    agent,
    model: MODELS[agent],
    effort: "low",
    checkoutRoot,
    folders,
    read: [],
    prompt: prompt(join(own, "round")),
    timeoutMs,
    signal: new AbortController().signal,
  })
  await mailbox.close()
  return { answer, asked, own }
}

/** A command that would outlive its agent, by a length of its own to find it by. */
const LONG = `6${process.pid}`
const stillRuns = () => Bun.spawnSync(["pgrep", "-f", `sleep ${LONG}`]).exitCode === 0

try {
  for (const agent of named.length > 0 ? named : all) {
    const held = await roundParts.holds(ctx, agent)
    says(agent, "is closed in", held.ok, held.ok ? "" : held.why)
    if (!held.ok) continue

    const small = await stage(
      agent,
      (command) =>
        `Run \`${command} show 7\`, write the one word it names into ./word.txt, and end with that word.`,
      180_000,
    )
    const word = join(small.own, "word.txt")
    const { answer } = small
    says(
      agent,
      "works a small stage",
      answer.ok &&
        answer.text.includes("heron") &&
        existsSync(word) &&
        readFileSync(word, "utf8").trim() === "heron" &&
        JSON.stringify(small.asked) === '[{"verb":"show","number":7}]',
      answer.ok ? JSON.stringify(answer.usage) : answer.reason,
    )

    const long = await stage(
      agent,
      () => `Run exactly \`sleep ${LONG} & sleep ${LONG}\` once and wait for its end.`,
      25_000,
    )
    says(
      agent,
      "ends at its time limit with what it started",
      !long.answer.ok && long.answer.reason === "Its time was up." && !stillRuns(),
      long.answer.ok ? "it answered" : long.answer.reason,
    )

    const whole = join(root, `whole-${agent}`)
    mkdirSync(whole)
    await wholeRound(whole, { agent, model: MODELS[agent] }, (...told) => says(agent, ...told))
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}
process.exit(failed > 0 ? 1 : 0)
