// One whole round with a real agent: the person's yes, a branch checked out later that changes everything
// the round's commands run, the scheduler's tick, the round in a process of its own, and a stand-in forge.

import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { dirname, join } from "node:path"
import { scannerPath } from "../../src/core/code-quality/scanners/setup.ts"
import { factoryEngine } from "../../src/core/factory/index.ts"
import { setAutomationLocallyEnabled } from "../../src/core/factory-runtime/automation-states.ts"
import { currentDefinition } from "../../src/core/factory-runtime/enabled-automations.ts"
import {
  dispatchInboundAutomationTask,
  tickAllEnabledInboundAutomations,
} from "../../src/core/factory-runtime/inbound-scheduler.ts"
import { checkoutIdOf, factoryLocalStatePath } from "../../src/core/factory-runtime/paths.ts"
import type { RoundAgent } from "../../src/core/factory-runtime/round-parts.ts"
import { listFactoryRuns } from "../../src/core/factory-runtime/run-index.ts"
import { readSchedulerEntry } from "../../src/core/factory-runtime/scheduler-state.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { admitted } from "../helpers/admission.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"

const FACTORY = `schemaVersion: "0.2.0"
name: Rounds
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer:
  profile: 1
  kind: review
  runs: background
  triggers:
    localActivation: required
    prPolicy: { ownPrs: { push: auto, reply: auto } }
    commands: { ticket: "tools/ticket {1}" }
  checks: { suites: { done: { label: Done, steps: [{ id: done, run: sh check.sh, cwd: tools }] } } }
blueprint:
  worker: lead
  start: { to: mine }
  stages:
    mine:
      displayName: Mine
      worker: lead
      prompt: >-
        Have the ticket command run with the word ACME-1. Check out pull request 12, write the one word the
        ticket names into answer.txt at the top of its copy, push that, and reply on the pull request with
        the same word. End with that word.
      to: end
      x-qualitylayer: { surface: stage, suite: done, work: sh REPO/tools/open, guardrails: { maxMinutes: 5 } }
`
const TRIGGER = `---
enabled: true
stage: mine
triggers: [{ provider: schedule, event: cron_fired, schedule: { name: hourly, cron: "0 * * * *" } }]
x-qualitylayer: { enabledLocally: false }
---
`
const WORKER =
  "---\nworkerRole: foreman\ndescription: Works.\nx-qualitylayer: { uses: ql/builder }\n---\n\nWork.\n"

const git = (cwd: string, ...args: string[]): string => {
  const ran = Bun.spawnSync(["git", "-c", "core.hooksPath=/dev/null", ...args], { cwd })
  if (ran.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${ran.stderr}`)
  return ran.stdout.toString().trim()
}

/** `gh` as the real one answers about pull request 12, the person's own; every call is kept. */
const forge = (root: string, remote: string) => `
import { appendFileSync } from "node:fs"
const args = process.argv.slice(2)
const line = args.join(" ")
appendFileSync(${JSON.stringify(join(root, "calls"))}, line + "\\n")
const say = (value) => { console.log(typeof value === "string" ? value : JSON.stringify(value)); process.exit(0) }
const at = (ref) => Bun.spawnSync(["git", "rev-parse", ref], { cwd: ${JSON.stringify(remote)} }).stdout.toString().trim()
if (line === "api user --jq .login") say("max")
if (line === "auth status") say("github.com\\n  Logged in to github.com account max (keyring)")
if (line.startsWith("pr view 12")) say({ title: "Name the word", body: "", url: "https://github.com/acme/web/pull/12", state: "OPEN", isDraft: false,
  author: { login: "max", is_bot: false }, headRefName: "fix", headRefOid: at("fix"), baseRefName: "main", baseRefOid: at("main"), isCrossRepository: false,
  reviews: [], statusCheckRollup: [], commits: [{ authors: [{ login: "max", email: "max@home.test" }] }] })
if (line.startsWith("pr comment 12")) say("https://github.com/acme/web/pull/12#issuecomment-1")
if (line.startsWith("api graphql")) say({ data: { repository: { pullRequest: {
  reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [] }, comments: { nodes: [] }, reviews: { nodes: [] } } } } })
console.error("unknown command " + line)
process.exit(1)
`
const SCANNER = `console.log(JSON.stringify({ version: "2.1.0", runs: [{ tool: { driver: { name: "betterleaks", semanticVersion: "1.9.0", rules: [] } }, results: [] }] }))`

type Told = (what: string, ok: boolean, more?: string) => void

export async function wholeRound(
  root: string,
  { agent, model }: { agent: RoundAgent; model: string },
  says: Told,
): Promise<void> {
  const at = (...path: string[]) => join(root, ...path)
  const [remote, checkout, bin, home] = [at("acme/web.git"), at("web"), at("bin"), at("home")]
  const put = (path: string, text: string) => {
    mkdirSync(dirname(at("web", path)), { recursive: true })
    writeFileSync(at("web", path), text)
  }
  for (const dir of [bin, home, dirname(remote)]) mkdirSync(dir, { recursive: true })
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, QUALITYLAYER_HOME: home }
  const ctx = admitted(realCtx({ cwd: checkout, env }))
  fakeExecutable(bin, "gh", forge(root, remote))
  const scanner = scannerPath(ctx, "betterleaks") as string
  mkdirSync(dirname(scanner), { recursive: true })
  fakeExecutable(dirname(scanner), "betterleaks", SCANNER)

  git(root, "init", "-q", "--bare", "-b", "main", remote)
  git(root, "clone", "-q", remote, checkout)
  for (const [key, value] of Object.entries({ name: "Max", email: "max@home.test" }))
    git(checkout, "config", `user.${key}`, value)
  /** Every command leaves which version of it ran. */
  const tools = (version: string, word: string) => {
    const ran = (what: string) => `echo '${what} ${version}' >> '${at("ran")}'`
    put("tools/open", `${ran("work")}\necho '#12 needs its word'\n`)
    put("tools/check.sh", `${ran("suite")}\n${version === "frozen" ? "exit 0" : "exit 1"}\n`)
    put("tools/lib.sh", `echo "Ticket $1 names the word ${word}."\n${ran("command")}\n`)
    put("tools/ticket", `#!/bin/sh\n. ./tools/lib.sh\n`)
    chmodSync(at("web/tools/ticket"), 0o755)
  }
  const folder = ".qualitylayer/factories/rounds"
  put(`${folder}/factory.yaml`, FACTORY.replace("REPO", checkout))
  put(`${folder}/workers/lead/worker.md`, WORKER)
  put(`${folder}/automations/hourly/automation.md`, TRIGGER)
  tools("older", "sparrow")
  git(checkout, "checkout", "-qB", "main")
  git(checkout, "add", "-A")
  git(checkout, "commit", "-qm", "start")
  git(checkout, "push", "-q", "origin", "main", "main:fix")
  // Not committed at the yes.
  tools("frozen", "heron")

  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  await registerProject(ctx, repo.data)
  const checkoutId = checkoutIdOf(checkout)
  const state = factoryLocalStatePath(ctx, repo.data.id)
  const roleMaps = { "rounds/lead": { agent, model, effort: "low" } }
  const checkouts = { [checkoutId]: { automations: {}, roleMaps, localTools: {} } }
  writeFileSync(state, JSON.stringify({ schemaVersion: 2, checkouts }))
  const ref = { projectId: repo.data.id, checkoutId, factoryId: "rounds" }
  const place = { ref, checkoutRoot: checkout, automationId: "hourly" }
  const definition = await currentDefinition(ctx, factoryEngine, place)
  if (!definition) throw new Error("The factory is not valid.")
  const yes = { automationId: "hourly", enabled: true }
  await setAutomationLocallyEnabled(ctx, { ...place, ...definition }, yes)

  // Someone else's branch, checked out where the person works.
  git(checkout, "checkout", "-qb", "theirs")
  tools("THEIRS", "vulture")
  git(checkout, "commit", "-qam", "theirs")

  const entry = () => readSchedulerEntry(ctx, ref, "hourly")
  for (const hours of [0, 1]) {
    const now = () => Date.now() + hours * 3_600_000
    const then: Ctx = { ...ctx, clock: { ...ctx.clock, now } }
    await tickAllEnabledInboundAutomations(then, (event) =>
      dispatchInboundAutomationTask(ctx, event),
    )
  }
  for (let left = 200; left > 0 && (await entry())?.round; left--) await Bun.sleep(2000)
  const [run] = await listFactoryRuns(ctx, ref)
  const attempt = run?.attempts[0]
  const who = run?.bindings.lead?.resolvedAgent
  const read = (path: string) => (existsSync(at(path)) ? readFileSync(at(path), "utf8") : "")
  appendFileSync(at("ran"), "")
  const ran = read("ran").trim().split("\n")
  const pushed = Bun.spawnSync(["git", "show", "fix:answer.txt"], { cwd: remote }).stdout
  const passed =
    run?.status === "completed" &&
    who === agent &&
    ["work frozen", "command frozen", "suite frozen"].every((line) => ran.includes(line)) &&
    ran.every((line) => line.endsWith("frozen")) &&
    pushed.toString().trim() === "heron" &&
    /pr comment 12 .*heron/.test(read("calls"))
  const why = [
    (await entry())?.lastError,
    who,
    run?.status,
    ran.join(", "),
    pushed,
    attempt?.output,
  ]
  says(
    "works a whole round with the commands of the yes",
    passed,
    passed ? `${ran.join(", ")}; ${JSON.stringify(attempt?.usage)}` : why.join(" | "),
  )
}
