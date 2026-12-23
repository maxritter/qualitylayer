// Commands as an agent's shell tool runs them: real processes under a process that carries the
// agent's name, which is how QualityLayer tells who asks. Its starter ends at once, so the agent that
// may have started the tests is not above it.

import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { BINARIES, type NativeAgent } from "../../src/core/agents/ids.ts"
import { claudeTranscript } from "./pickerTranscript.ts"
import { BINARY, type RunResult, type TmpRepo } from "./tmpRepo.ts"
import { until } from "./wakeSession.ts"

/** Runs the commands of a file one after the other, and keeps what each one printed. */
const AGENT = `import { appendFileSync, readFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
const file = process.env.QL_JOBS as string
for (const { argv, env } of JSON.parse(readFileSync(file, "utf8"))) {
  const { stdout, stderr, status } = spawnSync(argv[0], argv.slice(1), {
    env: { ...process.env, ...env },
    encoding: "utf8",
  })
  appendFileSync(\`\${file}.out\`, \`\${JSON.stringify({ stdout, stderr, code: status ?? 1 })}\\n\`)
  process.stdout.write(stdout)
}
appendFileSync(\`\${file}.done\`, "")
if (process.env.QL_STAY) setInterval(() => {}, 1000)
`

/** `helper` runs the command in an agent of its own, started by the first, with that session id. */
export type AgentJob = { args: string[]; env?: Record<string, string>; helper?: string }

let files = 0

/** The stand-in agent as a program and its script. */
export function agentProgram(
  repo: TmpRepo,
  agent: NativeAgent = "claude-code",
): [program: string, script: string] {
  const program = join(repo.root, BINARIES[agent])
  const script = join(repo.root, "agent.ts")
  if (!existsSync(program)) symlinkSync(process.execPath, program)
  writeFileSync(script, AGENT)
  return [program, script]
}

/** The commands as a file the stand-in agent runs (`QL_JOBS`). */
export function agentJobs(repo: TmpRepo, jobs: AgentJob[], agent: NativeAgent = "claude-code") {
  const program = agentProgram(repo, agent)
  const file = join(repo.root, `jobs-${files++}.json`)
  const argv = jobs.map(({ args, env, helper }) =>
    helper === undefined
      ? { argv: [BINARY, "--json", ...args], env }
      : {
          argv: program,
          env: {
            ...env,
            QL_JOBS: agentJobs(repo, [{ args }], agent),
            CLAUDE_CODE_SESSION_ID: helper,
            QL_STAY: "",
          },
        },
  )
  writeFileSync(file, JSON.stringify(argv))
  return file
}

/** What each command of the file answered, once they are all done. */
export async function agentAnswers(file: string): Promise<RunResult[]> {
  await until(() => existsSync(`${file}.done`))
  return readFileSync(`${file}.out`, "utf8")
    .trim()
    .split("\n")
    .map((line) => {
      const ran = JSON.parse(line) as Omit<RunResult, "json">
      let json: Record<string, unknown> = {}
      try {
        json = JSON.parse(ran.stdout) as Record<string, unknown>
      } catch {
        // Not every command answers in JSON.
      }
      return { ...ran, json }
    })
}

/** The commands run by one agent in the repository, its session named by `env`. */
export function runInAgent(
  repo: TmpRepo,
  jobs: AgentJob[],
  options: { agent?: NativeAgent; env?: Record<string, string>; cwd?: string } = {},
): Promise<RunResult[]> {
  const { agent = "claude-code", env = {}, cwd = repo.repo } = options
  const [program, script] = agentProgram(repo, agent)
  const file = agentJobs(repo, jobs, agent)
  Bun.spawnSync(["/bin/sh", "-c", `"${program}" "${script}" >/dev/null 2>&1 &`], {
    cwd,
    env: { ...repo.env, ...env, QL_JOBS: file },
  })
  return agentAnswers(file)
}

/** What the person typed in a chat, as Claude Code records it; a message may name when it was typed. */
export function typedIn(
  repo: Pick<TmpRepo, "home" | "repo">,
  session: string,
  ...said: (string | { words: string; at: number })[]
): void {
  const file = claudeTranscript(repo.home, repo.repo, session)
  mkdirSync(dirname(file), { recursive: true })
  const rows = said.map((message) => {
    const { words, at } = typeof message === "string" ? { words: message, at: Date.now() } : message
    return {
      type: "user",
      sessionId: session,
      timestamp: new Date(at).toISOString(),
      message: { role: "user", content: words },
    }
  })
  writeFileSync(file, rows.map((row) => JSON.stringify(row)).join("\n"))
}
