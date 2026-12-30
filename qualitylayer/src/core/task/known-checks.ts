// The project checks a new Plan starts with: the one its factory names, else those of the project's last
// shipped task, else what the repository's own files name. The agent corrects them, and the person approves them with the Plan.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { FactorySpec } from "../../factory-contracts.ts"
import { projectChecks } from "../docs/commands.ts"
import type { RepoRef } from "../paths.ts"
import { currentLines } from "../required-lines.ts"
import { isProjectCheck } from "../required-parse.ts"
import { listTasks } from "./store-identity.ts"
import { planDetailsText } from "./store-paths.ts"

/** A file only one package manager writes or reads. */
const MANAGER_FILES: readonly (readonly [file: string, manager: string])[] = [
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
  ["npm-shrinkwrap.json", "npm"],
  ["bunfig.toml", "bun"],
  ["pnpm-workspace.yaml", "pnpm"],
  [".yarnrc.yml", "yarn"],
]
/** A manager called by name: `bun test`, `pnpm install`, `yarn lint`. */
const CALLED = /(?:^|[\s`"'(;&|$])(bun|pnpm|yarn|npm)\s+(?:run|test|install|ci|add|i|x|exec|dlx)\b/m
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

type Package = { packageManager?: unknown; scripts?: Record<string, unknown> }

/** The repository's package manager: its own files, else what package.json, a script or the README names. */
async function managerOf({ has, read }: Files, { packageManager, scripts }: Package) {
  for (const [file, manager] of MANAGER_FILES) if (await has(file)) return manager
  const named = /^(?:bun|pnpm|yarn|npm)(?=@)/.exec(String(packageManager))?.[0]
  const called = (text: string) => CALLED.exec(text)?.[1]
  return (
    named ??
    called(Object.values(scripts ?? {}).join("\n")) ??
    called(await read("README.md")) ??
    "npm"
  )
}

async function packageChecks(files: Files): Promise<string[]> {
  let own: Package
  try {
    own = (JSON.parse(await files.read("package.json")) as Package | null) ?? {}
  } catch {
    return []
  }
  const scripts = own.scripts ?? {}
  const manager = await managerOf(files, own)
  return SCRIPTS.flatMap((names) => {
    const name = names.find((each) => {
      const script = scripts[each]
      return typeof script === "string" && !/no test specified|--watch\b/.test(script)
    })
    return name === undefined ? [] : [`${manager} run ${name}`]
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

/** A file a command names: `tests/server/pay.test.ts`, not a glob, a flag or a script. */
const NAMED_FILE = /(?<=^|[\s"'])(?!-)[\w@.-]+(?:\/[\w@.[\]-]+)+\.[a-z]{1,5}(?=$|[\s"'])/g
const MOVES_TO = /\bcd\s+([\w@./-]+)/

/** Every file the command names is still there: a check of a task gone by can name tests that are gone too. */
async function stillThere({ has }: Files, command: string): Promise<boolean> {
  const folder = MOVES_TO.exec(command)?.[1] ?? ""
  for (const file of command.match(NAMED_FILE) ?? [])
    if (!(await has(file)) && !(await has(join(folder, file)))) return false
  return true
}

async function lastShippedChecks(ctx: Ctx, repo: RepoRef): Promise<string[]> {
  const shipped = (await listTasks(ctx, repo))
    .filter((task) => task.stage === "shipped" && task.earlier !== true)
    .sort((a, b) => b.created - a.created)
  for (const task of shipped.slice(0, 5)) {
    const checks: string[] = []
    for (const check of projectChecks((await planDetailsText(ctx, task)) ?? ""))
      if (await stillThere(filesOf(ctx, repo.root), check)) checks.push(check)
    if (checks.length > 0) return checks
  }
  return []
}

/** The command a factory gives its project checks (`with: { command }`). */
const factoryCheck = (factory: Pick<FactorySpec, "suites"> | undefined): string | undefined =>
  Object.values(factory?.suites ?? {})
    .flatMap(({ steps }) => steps)
    .flatMap((step) => (step.kind === "builtin" && step.use === "project-checks" ? [step] : []))
    .at(0)?.with?.command

export async function knownChecks(
  ctx: Ctx,
  repo: RepoRef,
  factory?: Pick<FactorySpec, "suites">,
): Promise<string[]> {
  const named = factoryCheck(factory)
  const shipped = named ? [named] : await lastShippedChecks(ctx, repo)
  const known = shipped.length > 0 ? shipped : await detectedChecks(filesOf(ctx, repo.root))
  // A `run:` line of the person's instructions is a check of every task.
  const asked = (await currentLines(ctx)).filter(isProjectCheck).map((line) => line.run ?? "")
  return [...new Set([...known, ...asked])]
}
