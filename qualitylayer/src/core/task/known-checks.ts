// The project checks a new Plan starts with: those of the project's last shipped task, else what the
// repository's own files name. The agent corrects them, and the person approves them with the Plan.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { projectChecks } from "../docs/commands.ts"
import type { RepoRef } from "../paths.ts"
import { currentLines } from "../required-lines.ts"
import { isProjectCheck } from "../required-parse.ts"
import { listTasks } from "./store-identity.ts"
import { planDetailsText } from "./store-paths.ts"

const LOCKED: readonly (readonly [file: string, runner: string])[] = [
  ["bun.lock", "bun run"],
  ["bun.lockb", "bun run"],
  ["pnpm-lock.yaml", "pnpm run"],
  ["yarn.lock", "yarn run"],
]
const SCRIPTS: readonly (readonly string[])[] = [
  ["typecheck", "type-check", "check-types", "types", "tsc"],
  ["lint"],
  ["test"],
]

type Files = { has: (name: string) => Promise<boolean>; read: (name: string) => Promise<string> }

const filesOf = (ctx: Ctx, root: string): Files => ({
  has: (name) => ctx.fs.exists(join(root, name)),
  read: (name) => ctx.fs.readFile(join(root, name)).catch(() => ""),
})

async function packageChecks({ has, read }: Files): Promise<string[]> {
  let scripts: Record<string, unknown>
  try {
    scripts = (JSON.parse(await read("package.json")) as { scripts?: typeof scripts }).scripts ?? {}
  } catch {
    return []
  }
  let runner = "npm run"
  for (const [file, name] of LOCKED)
    if (await has(file)) {
      runner = name
      break
    }
  return SCRIPTS.flatMap((names) => {
    const name = names.find((each) => {
      const script = scripts[each]
      return typeof script === "string" && !/no test specified|--watch\b/.test(script)
    })
    return name === undefined ? [] : [`${runner} ${name}`]
  })
}

async function pythonChecks({ has, read }: Files): Promise<string[]> {
  const project = await read("pyproject.toml")
  const run = (await has("uv.lock")) ? "uv run " : ""
  const tested = /\bpytest\b/.test(project) || (await has("pytest.ini"))
  return [
    ...(/^\[tool\.ruff/m.test(project) ? [`${run}ruff check .`] : []),
    ...(tested ? [`${run}pytest`] : []),
  ]
}

/** The commands the repository's own files name for its tests, lint and types. */
async function detectedChecks(files: Files): Promise<string[]> {
  const makefile = await files.read("Makefile")
  const found = [
    ...(await packageChecks(files)),
    ...(await pythonChecks(files)),
    ...((await files.has("go.mod")) ? ["go vet ./...", "go test ./..."] : []),
    ...((await files.has("Cargo.toml")) ? ["cargo test"] : []),
    ...((await files.has("gradlew")) ? ["./gradlew test"] : []),
    ...((await files.has("pom.xml")) ? ["mvn -q test"] : []),
  ]
  if (found.length > 0) return found
  return ["lint", "test"]
    .filter((target) => new RegExp(`^${target}:`, "m").test(makefile))
    .map((target) => `make ${target}`)
}

async function lastShippedChecks(ctx: Ctx, repo: RepoRef): Promise<string[]> {
  const shipped = (await listTasks(ctx, repo))
    .filter((task) => task.stage === "shipped" && task.earlier !== true)
    .sort((a, b) => b.created - a.created)
  for (const task of shipped.slice(0, 5)) {
    const checks = projectChecks((await planDetailsText(ctx, task)) ?? "")
    if (checks.length > 0) return checks
  }
  return []
}

export async function knownChecks(ctx: Ctx, repo: RepoRef): Promise<string[]> {
  const shipped = await lastShippedChecks(ctx, repo)
  const known = shipped.length > 0 ? shipped : await detectedChecks(filesOf(ctx, repo.root))
  // A `run:` line of the person's instructions is a check of every task.
  const asked = (await currentLines(ctx)).filter(isProjectCheck).map((line) => line.run ?? "")
  return [...new Set([...known, ...asked])]
}
