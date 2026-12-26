// Check output diagnostics (`notRunReason`, outcome formatting, reply message assembly).

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { type CheckResult, type CheckScope, type Ran, RED_CHECK_MOVES } from "./checks-runner.ts"
import { type ParsedScriptRun, parseScriptRun, resolveScriptDir } from "./checks-script-parse.ts"
import { notIsolatedWords } from "./git/slice-tree.ts"
import { leftRunningLines } from "./left-running.ts"

/** A whole output line saying the command could not run, or the test run selected nothing. */
const REFUSALS = [
  /^error: Script not found ".*"$/,
  /^note: a package\.json script ".*" was not found$/,
  /^npm (?:error|ERR!) missing script: .+$/i,
  /^(?:ERR_PNPM_NO_SCRIPT|ERR_PNPM_NO_PKG_MANIFEST)\b.*$/,
  /^error Command ".*" not found\.$/,
  /^(?:\S+: )+(?:command )?not found$/,
  /^(?:sh|bash|zsh|dash): command not found: \S+$/,
  /^'.*' is not recognized as an internal or external command/,
  /^(?:Test Files|Tests)\s+(\d+)\s+skipped\s+\(\1\)$/,
  /^error: 0 test files matching\b.*$/,
  /^No tests found\b.*$/i,
  /^INCOMPLETE (?:BUILD|RUNTIME|GENERATED UI)\b.*\bno tests ran\b/i,
]

async function missingScriptReason(
  ctx: Ctx,
  cwd: string,
  parsed: ParsedScriptRun,
): Promise<string | null> {
  const dir = await resolveScriptDir(ctx, cwd, parsed)
  if (dir === null) return null
  const { name, runner } = parsed
  if (
    runner === "bun" &&
    ((await ctx.fs.exists(join(dir, name))) ||
      (await ctx.fs.exists(join(dir, "node_modules", ".bin", name))))
  )
    return null
  const manifest = join(dir, "package.json")
  if (!(await ctx.fs.exists(manifest))) return `no package.json in ${dir}`
  try {
    const scripts = (JSON.parse(await ctx.fs.readFile(manifest)) as { scripts?: object }).scripts
    return scripts !== undefined && name in scripts ? null : `package.json has no "${name}" script`
  } catch {
    return `package.json in ${dir} cannot be read`
  }
}

/**
 * Why a command that ran did none of its work, or null when it did. The runner's own refusal in its
 * output counts whatever the exit code; so does a script run where no package.json names it.
 */
export async function notRunReason(
  ctx: Ctx,
  command: string,
  cwd: string,
  ran: Ran,
): Promise<string | null> {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strips the colour codes of a runner's output
  const lines = ran.output.replace(/\u001b\[[0-9;]*m/g, "").split("\n")
  for (const line of lines) {
    const text = line.trim()
    if (REFUSALS.some((refusal) => refusal.test(text))) return text
  }
  if (ran.exit === 127) return "command not found (exit 127)"
  if (ran.exit !== 0) return null
  const script = parseScriptRun(command)
  return script === null ? null : missingScriptReason(ctx, cwd, script)
}

/** What one run returned, in words: `exit 2`, `exit 0, did none of its work (…)`. */
export function runOutcome(
  ran: Pick<Ran, "exit" | "timedOut">,
  notRun: string | null,
  where = "",
): string {
  const exit = `${ran.timedOut ? "stopped at the time limit" : ran.exit === null ? "no exit code" : `exit ${ran.exit}`}${where}`
  if (notRun === null) return exit
  return `${exit}, did none of its work (${notRun.length > 160 ? `${notRun.slice(0, 160)}…` : notRun})`
}

/** The failed command's own last line of output, so the reply carries its reason and not only an exit code. */
function lastWord(output: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strips the colour codes of a runner's output
  const lines = output.replace(/\u001b\[[0-9;]*m/g, "").split("\n")
  const last = lines.findLast((line) => line.trim() !== "")?.trim()
  if (last === undefined) return ""
  return ` Its output ends: "${last.length > 200 ? `${last.slice(0, 200)}…` : last}".`
}

/** What to do when a card's or slice's check is red for something a later card builds. */
const LATER_CARD_MOVE =
  'If it fails only because it names something a later card builds (a test file or a script step that does not exist yet), move that part of the verify line to the card that builds it, record it with qualitylayer plan amend --by agent --for T<n> --note "<why>", and run the check again.'

/** The reply's line for a failed command: which one, what it returned, and what a rerun on the clean copy returned. */
export function failedLine(
  command: string,
  ran: Ran,
  notRun: string | null,
  firstNotRun: string | null,
  whose: "slice" | "task" | null,
): string {
  if (ran.first === undefined)
    return `\`${command}\` failed: ${runOutcome(ran, notRun)}${whose !== null ? notIsolatedWords(ran) : ""}.${lastWord(ran.output)}`
  return `\`${command}\`: ${runOutcome(ran.first, firstNotRun, " in this checkout")}; run again on a copy of HEAD plus this ${whose ?? "slice"}'s own files: ${runOutcome(ran, notRun)}, so it failed.`
}

export function formatLeftOutSummary(isolatedFiles: Set<string>, strayFiles: Set<string>): string {
  const shownFiles = (files: string[]) =>
    `(${files.slice(0, 5).join(", ")}${files.length > 5 ? ", …" : ""})`
  const othersOut = [...isolatedFiles].filter((file) => !strayFiles.has(file))
  return [
    ...(othersOut.length > 0 || strayFiles.size === 0
      ? [
          `${othersOut.length} file${othersOut.length === 1 ? "" : "s"} other sessions changed here and have not committed ${shownFiles(othersOut)}`,
        ]
      : []),
    ...(strayFiles.size > 0
      ? [
          `${strayFiles.size} untracked file${strayFiles.size === 1 ? "" : "s"} no session of this task wrote ${shownFiles([...strayFiles])}`,
        ]
      : []),
  ].join(" and the ")
}

export function buildCheckReplyMessages(params: {
  scope: CheckScope
  whose: "task" | "slice"
  results: CheckResult[]
  projectionProblem: string[]
  isolatedCommands: string[]
  isolatedFiles: Set<string>
  strayFiles: Set<string>
  unsettledCommands: Set<string>
  rerunNotes: string[]
  failed: string[]
  yourself: string[]
  unavailableInputs: Set<string>
  changedWhileRunning: boolean
}): string[] {
  const {
    scope,
    whose,
    results,
    projectionProblem,
    isolatedCommands,
    isolatedFiles,
    strayFiles,
    unsettledCommands,
    rerunNotes,
    failed,
    yourself,
    unavailableInputs,
    changedWhileRunning,
  } = params
  const passedCommand = (command: string) =>
    results.some((result) => result.command === command && result.passed)
  const cleanPassed = isolatedCommands.filter(passedCommand)
  const cleanFailed = isolatedCommands.some((command) => !passedCommand(command))
  const red = (result: CheckResult) =>
    result.ran && !result.passed && !unsettledCommands.has(result.command)
  const leftOut = formatLeftOutSummary(isolatedFiles, strayFiles)
  const out: string[] = [...projectionProblem]
  if (cleanPassed.length > 0)
    out.push(
      `Passed on a clean copy: ${cleanPassed.map((command) => `\`${command}\``).join(", ")} failed in this checkout and passed on HEAD plus this ${whose}'s own files, without the ${leftOut}. The pass is recorded and nothing is left to fix for it; the log keeps both outputs.`,
    )
  out.push(...rerunNotes, ...failed, ...leftRunningLines(results))
  if (results.some(red)) out.push(scope.kind === "all" ? RED_CHECK_MOVES : LATER_CARD_MOVE)
  if (scope.kind === "all" && results.some((result) => result.notRun !== undefined))
    out.push(
      'Project checks run from the repository root (a subdirectory package needs `cd <dir> && …`). To fix a missing script or command in the Plan, update `**Project checks:**` and run `qualitylayer plan amend --by agent --note "<what changed and why>"`.',
    )
  if (results.some((result) => result.timedOut))
    out.push(
      "A check timed out after its recorded timeoutMs budget. Set QUALITYLAYER_CHECK_TIMEOUT_MS to a larger budget in milliseconds (up to 7200000), then rerun this scope; unchanged passing commands are reused. The timeout remains unverified evidence, never a pass.",
    )
  if (cleanFailed)
    out.push(
      `The clean copy left out the ${leftOut}. The failure is not theirs: fix it and run the check again. Installed dependencies were borrowed from this checkout; other ignored files, such as build output, are not in the copy.`,
    )
  if (yourself.length > 0)
    out.push(
      'For a technical command change, update its card or Plan and record qualitylayer plan amend --by agent --note "<what changed and why>", adding --for T<n> for a card. Otherwise run the command through your harness permission flow and keep its result for Verify. Preserve the person\'s approved decisions.',
    )
  if (unavailableInputs.size > 0)
    out.push(
      `Check input proof is unavailable: ${[...unavailableInputs].join("; ")}. These results carry no proof until the inputs can be read and checks run again.`,
    )
  else if (changedWhileRunning)
    out.push(
      "One of this task's files was saved while the check ran. The result stands as recorded; the next run of this check runs the command again instead of reusing it. Nothing to fix: go on, and run the check once more after your last edit if you need it as proof of the finished code.",
    )
  return out
}
