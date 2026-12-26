// install · update · uninstall. None is gated: a machine must be able to
// install, repair and remove QualityLayer without a licence.

import { type InstallOptions, install, uninstall, update } from "../../core/install/install.ts"
import { checkForUpdate } from "../../core/install/install-check.ts"
import { readManifest } from "../../core/install/manifest.ts"
import { appInstall, appPrograms } from "../../core/install/where.ts"
import { updateText } from "../../core/update/render.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { parseArgs } from "./shared.ts"

/** The file this process runs from, when it is the compiled binary. */
function runningBinary(): string | null {
  const script = process.argv[1] ?? ""
  return script.endsWith(".ts") || script.endsWith(".js") ? null : process.execPath
}

async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false
  process.stdout.write(`${question} [y/N] `)
  const lines = console[Symbol.asyncIterator]()
  const answer = await lines.next()
  await lines.return?.()
  return answer.done !== true && /^y(es)?$/i.test(answer.value.trim())
}

/** Each install step as it starts. */
export type InstallHooks = {
  progress?: (step: string) => void
  /** The binary to install, for a test that runs this in-process; the running binary otherwise. */
  source?: string
}

export async function installCmd(
  ctx: Ctx,
  args: string[],
  hooks: InstallHooks = {},
): Promise<Result<unknown>> {
  const source = hooks.source ?? runningBinary()
  if (source === null) {
    return err({ code: "bad_args", message: "install runs from the built binary (bun run build)" })
  }
  const refresh = args.includes("--refresh")
  const chosen = await chooseApp(ctx, args)
  if (!chosen.ok) return chosen
  const app = chosen.data

  return install(ctx, { source, refresh, progress: hooks.progress, app })
}

/**
 * The App install to make: `--app <folder>` names it, `--cli-only` asks for the full CLI, and a
 * plain install keeps an App install as it is, unless its App is gone (then the full CLI).
 */
async function chooseApp(ctx: Ctx, args: string[]): Promise<Result<InstallOptions["app"]>> {
  const { flags } = parseArgs(args, ["app"])
  if (flags.app === true) {
    return err({
      code: "bad_args",
      message: "--app needs the App's folder: install --app <folder>",
    })
  }
  if (flags["cli-only"] === true && flags.app !== undefined) {
    return err({ code: "bad_args", message: "--app and --cli-only cannot be used together" })
  }
  if (flags["cli-only"] === true) return ok(undefined)
  const kept = (await readManifest(ctx))?.app?.path
  const folder = flags.app ?? (kept !== undefined && appPrograms(kept) !== null ? kept : undefined)
  if (folder === undefined) return ok(undefined)
  return ok(appInstall(ctx, folder))
}

export async function uninstallCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  let purge = args.includes("--purge")
  if (!purge && !args.includes("--keep-data")) {
    purge = await confirm(
      `Also remove the licence, settings and task state in ${ctx.home}? Plans in your repositories stay.`,
    )
  }
  return uninstall(ctx, { purge })
}

export async function updateCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  if (args.some((arg) => arg.startsWith("--check"))) {
    if (args.length > 1 || args[0] !== "--check")
      return err({ code: "bad_args", message: "usage: qualitylayer update --check" })
    const checked = await checkForUpdate(ctx)
    return checked.ok ? { ...checked, terminalText: checked.data.message } : checked
  }
  const { flags } = parseArgs(args, ["version"])
  const version = typeof flags.version === "string" ? flags.version : undefined
  const result = await update(ctx, { version, force: args.includes("--force") })
  if (!result.ok) return result
  // The notes, grouped as the App's sheet groups them, then the closing line.
  const report = result.data
  const view = {
    from: report.from,
    to: report.to,
    updated: report.updated,
    app: report.app === true,
    message: report.message,
    notes: report.notes ?? null,
  }
  return ok({ ...report, printed: updateText(view) })
}
