import { expect, test } from "bun:test"
import { mkdirSync, realpathSync, rmSync } from "node:fs"
import { basename, delimiter, dirname, join } from "node:path"
import { BINARY, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

async function fixtureNative(dir: string, name: string, source: string) {
  const input = join(dir, `${name}.ts`)
  const executable = join(dir, name + (process.platform === "win32" ? ".exe" : ""))
  await Bun.write(input, source)
  const compiled = Bun.spawnSync([
    process.execPath,
    "build",
    "--compile",
    "--minify",
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
    input,
    "--outfile",
    executable,
  ])
  expect(compiled.exitCode, compiled.stderr.toString()).toBe(0)
  return executable
}

async function fixtureProfile(fixture: TmpRepo, executable: string) {
  const claude = join(fixture.home, ".claude")
  const codex = join(fixture.home, ".codex")
  mkdirSync(claude, { recursive: true })
  mkdirSync(codex, { recursive: true })
  await Bun.write(
    join(claude, "settings.json"),
    JSON.stringify({ apiKeyHelper: "do-not-run-fixture-key-helper" }),
  )
  await Bun.write(join(codex, "auth.json"), JSON.stringify({ fixture: "account-only" }))
  const secondary = await fixtureNative(
    dirname(executable),
    "codex",
    'if (process.argv[2] === "--version") console.log("codex-cli 0.163.0")\n',
  )
  return {
    ...fixture.env,
    ...(process.env.QUALITYLAYER_TEST_TRIAL_KEY_FILE
      ? { QUALITYLAYER_TEST_TRIAL_KEY_FILE: process.env.QUALITYLAYER_TEST_TRIAL_KEY_FILE }
      : {}),
    PATH: `${dirname(executable)}${delimiter}${fixture.env.PATH}`,
    CLAUDE_CONFIG_DIR: claude,
    CODEX_HOME: codex,
    QUALITYLAYER_RELEASE_CLAUDE: realpathSync(executable),
    QUALITYLAYER_RELEASE_CODEX: realpathSync(secondary),
  }
}

const fakePreamble = `
const args = process.argv.slice(2)
if (args[0] === "--version") { console.log("2.1.302 (Claude Code)"); process.exit(0) }
if (args[0] === "mcp" || args[0] === "auth") process.exit(0)
if (args[0] !== "-p") throw new Error("Unexpected fixture client invocation")
const session = crypto.randomUUID()
process.env.CLAUDE_CODE_SESSION_ID = session
console.log(JSON.stringify({ type: "system", subtype: "init", session_id: session }))
const run = (...args) => {
  const child = Bun.spawnSync(["qualitylayer", ...args], { env: process.env, stdout: "pipe", stderr: "pipe" })
  if (child.exitCode !== 0) throw new Error(child.stdout.toString() + child.stderr.toString())
}
`

test("strict-stop rejects a fixture client exit with an undelivered set Need", async () => {
  const fixture = await tmpRepo()
  const agentDir = join(fixture.root, "fake-agent")
  mkdirSync(agentDir, { recursive: true })
  const reportPath = join(fixture.root, "strict-report.json")
  const executable = await fixtureNative(
    agentDir,
    "claude",
    `${fakePreamble}
run("task", "start", "strict need exit", "--json")
run("need", "A service login. The fixture cannot sign in.", "--for", "T1", "--kind", "login")
for await (const path of new Bun.Glob("projects/*/tasks/*/needs.json").scan({ cwd: process.env.QUALITYLAYER_HOME, absolute: true })) {
  const data = await Bun.file(path).json()
  data.needs[0].state = "set"
  data.needs[0].set = { at: Date.now(), note: "Ready locally" }
  data.needs[0].told = false
  await Bun.write(path, JSON.stringify(data))
}
`,
  )
  let runRoot: string | null = null
  try {
    const child = Bun.spawn(
      [
        "bun",
        join(import.meta.dir, "../release/run-agent.ts"),
        "--agent",
        "claude-code",
        "--plan-only",
        "--strict-stop",
        "--binary",
        BINARY,
        "--keep",
        "--report",
        reportPath,
      ],
      {
        cwd: join(import.meta.dir, "../.."),
        env: await fixtureProfile(fixture, executable),
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    expect(code, `${stdout}\n${stderr}`).toBe(1)
    const report = await Bun.file(reportPath).json()
    runRoot = dirname(report.repo)
    expect(report.ok).toBe(false)
    // The planner ended its turn at the Plan before the person decided: strict-stop rejects without a follow-up.
    expect(report.reason).toMatch(
      /(App work was (still )?pending|ended its turn at the Plan step).*\(--strict-stop\)/,
    )
    expect([...new Bun.Glob("plan-*.jsonl").scanSync({ cwd: report.logs })]).toEqual([
      "plan-1.jsonl",
    ])
  } finally {
    if (runRoot && basename(runRoot).startsWith("qualitylayer-gate-claude-code-"))
      rmSync(runRoot, { recursive: true, force: true })
    fixture.cleanup()
  }
})

test("a lost evaluation Cockpit fails without another agent continuation", async () => {
  const fixture = await tmpRepo()
  const agentDir = join(fixture.root, "fake-agent")
  mkdirSync(agentDir, { recursive: true })
  const reportPath = join(fixture.root, "report.json")
  const executable = await fixtureNative(
    agentDir,
    "claude",
    `${fakePreamble}
run("task", "start", "exercise runner failure", "--json")
const lock = await Bun.file(process.env.QUALITYLAYER_HOME + "/cockpit.lock").json()
process.kill(lock.pid, "SIGTERM")
await Bun.sleep(60_000)
`,
  )
  const runner = Bun.spawn(
    [
      "bun",
      join(import.meta.dir, "../release/run-agent.ts"),
      "--agent",
      "claude-code",
      "--plan-only",
      "--binary",
      BINARY,
      "--keep",
      "--report",
      reportPath,
    ],
    {
      cwd: join(import.meta.dir, "../.."),
      env: await fixtureProfile(fixture, executable),
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  const timer = setTimeout(() => runner.kill(), 15_000)
  let runRoot: string | null = null
  try {
    const [code, stdout, stderr] = await Promise.all([
      runner.exited,
      new Response(runner.stdout).text(),
      new Response(runner.stderr).text(),
    ])
    expect(code, `${stdout}\n${stderr}`).toBe(1)
    expect(await Bun.file(reportPath).exists(), `no report written:\n${stdout}\n${stderr}`).toBe(
      true,
    )
    const report = await Bun.file(reportPath).json()
    runRoot = dirname(report.repo)
    expect(report.ok).toBe(false)
    expect(report.reason).toMatch(/Cockpit.*(exited|unavailable)/)
    expect(report.binaryRevision).toMatch(/^[a-f0-9]{64}$/)
    const sessions = [...new Bun.Glob("plan-*.jsonl").scanSync({ cwd: report.logs })]
    expect(sessions).toEqual(["plan-1.jsonl"])
  } finally {
    clearTimeout(timer)
    if (runRoot && basename(runRoot).startsWith("qualitylayer-gate-claude-code-"))
      rmSync(runRoot, { recursive: true, force: true })
    fixture.cleanup()
  }
})
