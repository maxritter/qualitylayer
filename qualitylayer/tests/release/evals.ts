// Phase evals: what each step leaves behind, judged on a real agent's work.
//
//   bun run evals [--agent claude-code|codex] [--model <m>] [--only plan,implement]
//                 [--spec-report <file>] [--bugfix-report …] [--product-report …] [--<run>-report …]
//
// Real runs through the release-gate runner, the ones the selected evals name (a check can name
// a run of its own): a feature, a bug fix, a correction in the final review, an open product question,
// a UI task and a change handed back as a prompt. Then every tests/evals/<phase>.json is checked against the
// repository, the task's runtime folder and a few commands. Run before releases, not per commit:
// it costs real agent time.

import { mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { EvalDocuments } from "./eval-documents.ts"
import { type Check, evalProblems, RUN_KINDS, type RunKind } from "./eval-shape.ts"
import { plainQuestions } from "./transcript.ts"

type Eval = { phase: string; run: RunKind; about: string; checks: Check[] }

/** How each run is started; spec uses the release gate's own reference problem. */
const RUNS: Record<RunKind, string[]> = {
  spec: [],
  bugfix: [
    "--problem",
    "wordcount crashes with an ENOENT stack trace when the file does not exist; it should print 'wordcount: cannot read <file>' to stderr and exit 1",
  ],
  correction: ["--correction"],
  visual: ["--fixture", "ui", "--plan-only"],
  // What to build is open: no reference, several plausible first releases.
  product: [
    "--plan-only",
    "--problem",
    "writers want wordcount to help them keep track of their progress on a manuscript",
  ],
  // The person asks for a plain prompt instead of a task: the Plan hands it back. QualityLayer never
  // hands a request back on its own judgement.
  handback: [
    "--handback",
    "--problem",
    "change the usage message to read 'usage: wordcount FILE' instead of 'usage: wordcount <file>'. This is tiny: just give me a ready prompt for my agent instead of a task",
  ],
}
export type Report = {
  ok: boolean
  reason: string
  repo: string
  state: string
  slug: string
  stage: string
  logs?: string
  correctionRequested?: boolean
}

/** `(?i)`, `(?m)` and `(?s)` prefixes, as written in the eval files, become JavaScript flags. */
function regex(pattern: string): RegExp {
  let flags = ""
  let body = pattern
  for (let m = body.match(/^\(\?([ims]+)\)/); m !== null; m = body.match(/^\(\?([ims]+)\)/)) {
    flags += m[1]
    body = body.slice(m[0].length)
  }
  return new RegExp(body, [...new Set(flags)].join(""))
}

async function run(runKind: RunKind, agent: string, model?: string): Promise<Report> {
  const reportPath = join(
    process.env.TMPDIR ?? "/tmp",
    `qualitylayer-eval-${runKind}-${Date.now()}.json`,
  )
  const proc = Bun.spawn(
    [
      "bun",
      join(import.meta.dir, "run-agent.ts"),
      "--agent",
      agent,
      "--keep",
      "--report",
      reportPath,
      ...RUNS[runKind],
      ...(model !== undefined ? ["--model", model] : []),
    ],
    { stdout: "inherit", stderr: "inherit" },
  )
  await proc.exited
  return (await Bun.file(reportPath).json()) as Report
}

export async function judge(
  check: Check,
  report: Report,
  documents = new EvalDocuments(),
): Promise<string | null> {
  if (check.stage !== undefined) {
    return report.stage === check.stage ? null : `stage is ${report.stage}, expected ${check.stage}`
  }
  if (check.reportField !== undefined) {
    return report[check.reportField] === check.equals
      ? null
      : `${check.reportField} is ${String(report[check.reportField])}, expected ${String(check.equals)}`
  }
  if (check.transcript === "no-plain-question") {
    if (report.logs === undefined) return "question tool: no recorded agent trace"
    const asked: string[] = []
    for (const file of new Bun.Glob("*.jsonl").scanSync({ cwd: report.logs })) {
      asked.push(...plainQuestions(readFileSync(join(report.logs, file), "utf8")))
    }
    return asked.length === 0
      ? null
      : `${asked.length} turn(s) ended in a plain-text question, first: "${(asked[0] ?? "").slice(-160)}"`
  }
  let text = ""
  let label = ""
  if (check.file !== undefined || check.target !== undefined) {
    try {
      const evidence = documents.read(check, report)
      for (const body of evidence.texts) {
        const problem = assertions(check, body, evidence.label)
        if (problem !== null) return problem
      }
      return null
    } catch (error) {
      return `document evidence: ${(error as Error).message}`
    }
  } else if (check.command !== undefined || check.git !== undefined) {
    // `{eval-checks}` names tests/release/eval-checks.ts, the checks that read documents together.
    const command = (check.command ?? ["git", ...(check.git as string[])]).map((part) =>
      part.replaceAll("{eval-checks}", join(import.meta.dir, "eval-checks.ts")),
    )
    label = command.join(" ")
    // Plain output: a FORCE_COLOR in the caller's shell would wrap numbers in colour codes.
    const evalHome = join(report.state, "eval-home")
    mkdirSync(evalHome, { recursive: true })
    const env: Record<string, string | undefined> = {
      ...process.env,
      HOME: evalHome,
      QUALITYLAYER_HOME: report.state,
      TMPDIR: report.state,
      QUALITYLAYER_TELEMETRY: "0",
      NO_COLOR: "1",
    }
    delete env.FORCE_COLOR
    const proc = Bun.spawnSync(command, { cwd: report.repo, env, stdout: "pipe", stderr: "pipe" })
    text = proc.stdout.toString()
    if (check.exitCode !== undefined && proc.exitCode !== check.exitCode) {
      return `${label}: exit ${proc.exitCode}, expected ${check.exitCode}`
    }
  }
  return assertions(check, text, label, true)
}

/** `output`: the text is a command's output, quoted in a failure so the problems it names are seen. */
function assertions(check: Check, text: string, label: string, output = false): string | null {
  if (check.mustMatch !== undefined && !regex(check.mustMatch as string).test(text)) {
    const shown = text.trim().replace(/\s+/g, " ").slice(0, 400)
    return `${label}: does not match ${check.mustMatch}${output && shown !== "" ? ` (output: ${shown})` : ""}`
  }
  if (check.mustNotMatch !== undefined && regex(check.mustNotMatch as string).test(text)) {
    return `${label}: matches ${check.mustNotMatch}`
  }
  return null
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const flag = (name: string) => {
    const i = args.indexOf(`--${name}`)
    return i === -1 ? undefined : args[i + 1]
  }
  // A run costs real agent time: anything unknown (--help included) spends nothing.
  const known = new Set(["agent", "model", "only", ...RUN_KINDS.map((kind) => `${kind}-report`)])
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i]?.replace(/^--/, "") ?? ""
    if (!args[i]?.startsWith("--") || !known.has(name) || args[i + 1] === undefined) {
      console.error(
        "usage: bun run evals [--agent claude-code|codex] [--model <m>] [--only <phase,…>] [--<run>-report <file>]",
      )
      process.exit(2)
    }
  }
  const agent = flag("agent") ?? "claude-code"
  const only = flag("only")?.split(",")
  const dir = join(import.meta.dir, "..", "evals")
  const evals: Eval[] = []
  for await (const file of new Bun.Glob("*.json").scan({ cwd: dir })) {
    const loaded = (await Bun.file(join(dir, file)).json()) as Eval
    const malformed = evalProblems(loaded)
    if (malformed.length > 0) {
      console.error(`tests/evals/${file}: ${malformed.join("; ")}`)
      process.exit(2)
    }
    if (only === undefined || only.includes(loaded.phase)) evals.push(loaded)
  }
  const documents = new EvalDocuments()
  // --<kind>-report judges a kept run again instead of paying for a new one.
  const reports: Partial<Record<RunKind, Report>> = {}
  const needed = (kind: RunKind) =>
    evals.some((e) => e.run === kind || e.checks.some((c) => c.run === kind))
  for (const kind of RUN_KINDS) {
    if (!needed(kind)) continue
    const given = flag(`${kind}-report`)
    reports[kind] =
      given !== undefined
        ? ((await Bun.file(given).json()) as Report)
        : await run(kind, agent, flag("model"))
  }

  let failed = 0
  for (const item of evals.sort((a, b) => a.phase.localeCompare(b.phase))) {
    const problems: string[] = []
    const failedRuns = new Set<RunKind>()
    for (const check of item.checks) {
      const kind = check.run ?? item.run
      const report = reports[kind] as Report
      if (!report.ok) {
        if (!failedRuns.has(kind)) problems.push(`${kind} run failed: ${report.reason}`)
        failedRuns.add(kind)
        continue
      }
      const problem = await judge(check, report, documents)
      if (problem !== null) problems.push(check.run !== undefined ? `${kind}: ${problem}` : problem)
    }
    failed += problems.length > 0 ? 1 : 0
    console.log(
      `${problems.length === 0 ? "PASS" : "FAIL"}  ${item.phase.padEnd(10)} ${item.about}`,
    )
    for (const problem of problems) console.log(`        ${problem}`)
  }
  console.log(`\n${evals.length - failed}/${evals.length} phase evals pass on ${agent}`)
  for (const [kind, report] of Object.entries(reports))
    console.log(`  ${kind} run kept at ${report?.repo}`)
  process.exit(failed === 0 ? 0 : 1)
}

if (import.meta.main) await main()
