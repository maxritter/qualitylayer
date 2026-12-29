// What the person's yes to a trigger covers: the factory's files, the commands a round runs with their
// sign-ins, and the files of the repository that say what those commands do.

import { posix } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  FactoryAutomationDef,
  FactoryBuiltinCheckUse,
  FactoryParameterDef,
  FactorySpec,
  FactorySuiteStep,
} from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { resolveComponent } from "../factory/components/resolve.ts"
import { personalDir } from "../factory/personal-dir.ts"
import { isRecord, recordOrEmpty } from "../factory/plain-record.ts"
import { ownValue } from "../own-value.ts"
import { sha256Text } from "./pin-record.ts"
import { collectStages } from "./stage-map.ts"

/** Why a trigger stops, or a round ends, once the files no longer are what the person said yes to. */
export const CONSENT_CHANGED =
  "The factory, or a file its commands run, changed since you switched this trigger on. It waits until you have seen it again and switch it on."

/** A command line and the folder of the checkout it starts in. */
type RoundCommand = { run: string; cwd: string }
type Acting = { spec: FactorySpec; automation: FactoryAutomationDef }

const at = (run: string, cwd = "."): RoundCommand => ({ run, cwd: posix.normalize(cwd || ".") })

type Values = Readonly<Record<string, string | boolean | number>>
const defaultsOf = (defs: Readonly<Record<string, FactoryParameterDef>>): Values =>
  Object.fromEntries(Object.entries(defs).map(([id, def]) => [id, def.default]))
const filled = (run: string, values: Values): string =>
  run.replace(/\{param:([\w.-]+)\}/g, (as, id: string) => String(ownValue(values, id) ?? as))

/** The tools a built-in check starts. A regression test only looks for files. */
function builtinCommands(use: FactoryBuiltinCheckUse | undefined): RoundCommand[] {
  if (use === undefined || use === "regression-test" || use === "sonar") return []
  if (use === "project-checks")
    return [at("project-checks: the commands an open Plan in this checkout names")]
  return [at(use)]
}

async function stepCommands(
  ctx: Ctx,
  checkoutRoot: string,
  spec: FactorySpec,
  step: FactorySuiteStep,
): Promise<RoundCommand[]> {
  const values = defaultsOf(spec.parameters)
  if (step.kind === "custom") return [at(filled(step.run, values), step.cwd)]
  if (step.kind === "builtin")
    return step.use === "sonar" && step.with?.command
      ? [at(filled(step.with.command, values))]
      : builtinCommands(step.use)
  const scope = { projectId: "", checkoutId: "", personal: personalDir(spec.relDir) }
  const component = await resolveComponent(ctx, checkoutRoot, scope, step.component)
  if (!component) return []
  const { command, descriptor, engineId } = component
  if (!command)
    return builtinCommands(engineId?.replace("ql/check/", "") as FactoryBuiltinCheckUse | undefined)
  const own = { ...defaultsOf(descriptor.params), ...values, ...step.with }
  const folder = descriptor.relDir ?? step.component
  return [at(filled(command.run, own).replaceAll("{component}", folder))]
}

/** Every command QualityLayer runs in a round with the person's sign-ins. */
export async function roundCommands(
  ctx: Ctx,
  checkoutRoot: string,
  { spec, automation }: Acting,
): Promise<RoundCommand[]> {
  const work = [...collectStages(spec).values()].flatMap(({ stage }) => stage.work ?? [])
  const steps = Object.values(spec.suites).flatMap((suite) => suite.steps)
  const checks = await Promise.all(steps.map((step) => stepCommands(ctx, checkoutRoot, spec, step)))
  const named = Object.values(automation.commands ?? {})
  return [...work.map((run) => at(run)), ...checks.flat(), ...named.map((run) => at(run))]
}

const JAVASCRIPT = [
  "package.json",
  "bunfig.toml",
  ".npmrc",
  ".yarnrc",
  ".yarnrc.yml",
  ".pnpmfile.cjs",
  "pnpm-workspace.yaml",
  "turbo.json",
  "nx.json",
]
/** The files that say what a task runner does, by the name it is started with. */
const RUNNERS: readonly (readonly [RegExp, readonly string[]])[] = [
  [/^(?:bunx?|node|npm|npx|pnpm|pnpx|yarn|corepack|turbo|nx|lerna)$/, JAVASCRIPT],
  [/^deno$/, ["deno.json", "deno.jsonc", "package.json"]],
  [/^g?make$/, ["GNUmakefile", "makefile", "Makefile"]],
  [/^just$/, ["justfile", "Justfile", ".justfile"]],
  [/^task$/, ["Taskfile.yml", "Taskfile.yaml", "taskfile.yml", "taskfile.yaml"]],
  [/^mise$/, ["mise.toml", ".mise.toml"]],
  [
    /^(?:uvx?|poetry|poe|pdm|hatch|rye|tox|nox|inv|invoke)$/,
    ["pyproject.toml", "tox.ini", "noxfile.py", "tasks.py"],
  ],
  [/^(?:rake|bundle)$/, ["Rakefile", "Gemfile"]],
  [/^gradlew?$/, ["build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts"]],
  [/^mvnw?$/, ["pom.xml"]],
  [/^cargo$/, [".cargo/config.toml"]],
  [/^composer$/, ["composer.json"]],
  [/^qlty$/, [".qlty/qlty.toml"]],
]

const SCRIPT =
  /\.(?:[cm]?[jt]sx?|sh|bash|zsh|fish|py|rb|pl|php|lua|awk|jq|go|exs?|swift|kts|mk|ps1|cmd|bat)$/i
/** Where a command goes before it runs something: `cd tools`, `make -C tools`, `bun --cwd=tools`. */
const GOES_TO =
  /(?:\bcd|\s-[CwF]|\s--(?:cwd|prefix|dir|directory|project|workspace|filter))[\s=]+["']?([\w./@-]+)/g

/** A path inside the checkout, written from its root; null for one outside it. */
function inside(folder: string, word: string): string | null {
  const path = posix.join(folder, word)
  return word === "" || /^(?:-|~|\.\.(?:\/|$))/.test(path) ? null : path
}

/** The text of a file a command would run; null for one it only reads, which changes as it is used. */
async function scriptText(ctx: Ctx, path: string): Promise<string | null> {
  const stat = await ctx.fs.stat?.(path).catch(() => null)
  if (!stat) return null
  const runs = SCRIPT.test(path) || ((stat.mode ?? 0) & 0o111) !== 0
  if (!runs && posix.extname(path) !== "") return null
  const text = await ctx.fs.readFile(path).catch(() => null)
  return runs || text?.startsWith("#!") ? text : null
}

/** A package.json's scripts; null for one that is no JSON. The rest of it changes with every dependency. */
function scriptsOf(text: string): { scripts: Record<string, unknown>; manager: unknown } | null {
  try {
    const manifest: unknown = JSON.parse(text)
    return isRecord(manifest)
      ? { scripts: recordOrEmpty(manifest.scripts), manager: manifest.packageManager }
      : null
  } catch {
    return null
  }
}

/** What a runner's file says of the words it was started with: what counts of it, and what runs next. */
function readRunner(file: string, text: string, words: readonly string[]) {
  const manifest = posix.basename(file) === "package.json" ? scriptsOf(text) : null
  if (!manifest) return { counts: text, next: [text] }
  const next = Object.entries(manifest.scripts).flatMap(([name, line]) => {
    const started = words.includes(name) || words.includes(name.replace(/^(?:pre|post)/, ""))
    return started && typeof line === "string" ? [line] : []
  })
  return { counts: JSON.stringify(manifest), next }
}

function runnerFiles(words: readonly string[], folders: readonly string[]): string[] {
  const programs = words.map((word) => posix.basename(word).replace(/\.(?:cmd|exe)$/i, ""))
  const names = RUNNERS.flatMap(([runner, files]) =>
    programs.some((program) => runner.test(program)) ? files : [],
  )
  // Most runners look for their file in the folder they start in, and then above it.
  const above = new Set(["."])
  for (let folder of folders)
    for (; folder !== "." && folder !== "/"; folder = posix.dirname(folder)) above.add(folder)
  return [...above].flatMap((folder) => names.map((name) => posix.join(folder, name)))
}

/** A command line's words, and the folders of the checkout they may be meant from. */
function readLine(ctx: Ctx, checkoutRoot: string, { run, cwd }: RoundCommand) {
  const home = ctx.env.get("HOME") ?? "~"
  const text = run
    .replaceAll("\\", "/")
    .replace(/(?:~|\$HOME|\$\{HOME\})(?=\/)/g, () => home)
    .replaceAll(checkoutRoot, "")
  const starts = [...new Set([".", cwd])]
  const goes = [...text.matchAll(GOES_TO)].flatMap(([, folder = ""]) =>
    starts.flatMap((start) => inside(start, folder) ?? []),
  )
  return {
    words: [...new Set(text.split(/[\s"'`;|&()=<>{}[\],$]+/))],
    folders: [...new Set([...starts, ...goes])],
  }
}

/**
 * The files of the checkout that decide what the commands do: every script a command names, what its
 * task runner reads, and the scripts that names in turn. What a script calls or imports is not followed.
 */
async function decidingFiles(
  ctx: Ctx,
  checkoutRoot: string,
  commands: readonly RoundCommand[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  const lines = new Map<string, RoundCommand>()
  const add = (line: RoundCommand) => lines.set(`${line.cwd}\0${line.run}`, line)
  commands.forEach(add)
  // It grows while it is walked: a runner's file names further commands.
  for (const line of lines.values()) {
    const { words, folders } = readLine(ctx, checkoutRoot, line)
    const named = folders.flatMap((from) => words.flatMap((word) => inside(from, word) ?? []))
    for (const path of new Set(named)) {
      const text = await scriptText(ctx, posix.join(checkoutRoot, path))
      if (text !== null) found.set(path, text)
    }
    for (const file of runnerFiles(words, folders)) {
      const text = await ctx.fs.readFile(posix.join(checkoutRoot, file)).catch(() => null)
      if (text === null) continue
      const { counts, next } = readRunner(file, text, words)
      found.set(file, counts)
      for (const run of next) add(at(run, posix.dirname(file)))
    }
  }
  return found
}

/**
 * What the person's yes to a trigger is for: the factory's files, and for a round the files that decide
 * what its commands do. A pull or another branch that changes one asks again.
 */
export async function consentDigest(
  ctx: Ctx,
  checkoutRoot: string,
  { treeDigest, ...acting }: Acting & { treeDigest: string },
): Promise<string> {
  if (!acting.spec.background) return treeDigest
  const commands = await roundCommands(ctx, checkoutRoot, acting)
  const found = [...(await decidingFiles(ctx, checkoutRoot, commands))]
  if (found.length === 0) return treeDigest
  return sha256Text(JSON.stringify([treeDigest, found.sort(([a], [b]) => byCode(a, b))]))
}
