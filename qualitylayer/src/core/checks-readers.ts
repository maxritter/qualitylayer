// Which project checks may run beside another one: those that only read. Whether two test suites share a
// port, a database or a build folder is written nowhere, so a command counts only when every part of it
// is a linter, a format check or a type check by name. Anything else keeps its turn.

import { join, resolve } from "node:path"
import type { Ctx } from "../ctx.ts"
import { parseScriptRun, resolveScriptDir } from "./checks-script-parse.ts"

/** What starts the program itself: `npx`, `uv run --frozen`, `python -m`, or its folder. */
const LAUNCHER =
  /^(?:(?:npx|bunx|bun\s+x|(?:npm|pnpm|yarn)\s+exec|(?:uv|poetry|pdm)\s+run)(?:\s+--\S*)*\s+|python3?\s+-m\s+)?(?:[\w./-]+\/)?/
const READER =
  /^(?:eslint|oxlint|stylelint|mypy|pyright|basedpyright|flake8|pylint|shellcheck|actionlint|yamllint|biome\s+(?:check|ci|lint|format)|ruff\s+check|golangci-lint\s+run|go\s+vet)(?=\s|$)/
/** These write unless they are told not to. */
const READER_WHEN_TOLD =
  /^(?:(?:vue-)?tsc\s.*--noEmit|prettier\s.*(?:--check|-c)|(?:black|isort|ruff\s+format|cargo\s+fmt)\s.*--check)(?=\s|$)/
const WRITES =
  /\s(?:--(?:fix|write|unsafe|watch|install|add-noqa|update|init|build)[\w-]*|-w|-b)(?=[\s=]|$)/
/** More shell than `a && b`: pipes, redirections, substitutions, background jobs. */
const SHELL = /[;|&<>`$(){}\n]/
const FOLDER = /^cd\s+([\w./-]+)$/

async function scriptReads(ctx: Ctx, cwd: string, part: string, depth: number): Promise<boolean> {
  const script = parseScriptRun(part)
  const dir = script === null ? null : await resolveScriptDir(ctx, cwd, script)
  if (script === null || dir === null || depth > 3) return false
  try {
    const manifest = JSON.parse(await ctx.fs.readFile(join(dir, "package.json")))
    const scripts = (manifest.scripts ?? {}) as Record<string, string | undefined>
    if (scripts[`pre${script.name}`] ?? scripts[`post${script.name}`]) return false
    return onlyReads(ctx, dir, scripts[script.name] ?? "", depth + 1)
  } catch {
    return false
  }
}

/** Whether every part of a command line only reads the checkout, a package script by what it runs. */
export async function onlyReads(ctx: Ctx, cwd: string, command: string, depth = 0) {
  if (SHELL.test(command.replaceAll("&&", ""))) return false
  let folder = cwd
  const parts = command.split("&&").map((part) => part.trim())
  for (const part of parts) {
    const into = FOLDER.exec(part)?.[1]
    const program = part.replace(LAUNCHER, "")
    if (into !== undefined && parts.length > 1) folder = resolve(folder, into)
    else if (WRITES.test(part)) return false
    else if (!READER.test(program) && !READER_WHEN_TOLD.test(program))
      if (!(await scriptReads(ctx, folder, part, depth))) return false
  }
  return true
}
