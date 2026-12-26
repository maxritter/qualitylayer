// A check's command as the process it starts: placeholders filled in, quoted for this platform's shell.

import { ownValue } from "../own-value.ts"
import { shellQuote } from "../shell.ts"

type CommandLineInput = {
  /** A shell command with safe placeholders. */
  command: string
  repoRoot: string
  componentDir?: string
  since?: string
  base?: string
  params?: Readonly<Record<string, string | boolean | number>>
}

/**
 * One argument in double quotes for `cmd /c`, as the program behind it reads it: a quote is doubled,
 * backslashes before a quote are too, and a percent sign stands outside the quotes with a caret, so
 * no variable is expanded. A line break would end the command, so it becomes a space.
 */
function cmdQuote(value: string): string {
  const inner = value
    .replace(/[\r\n]+/g, " ")
    .replace(/\\+/g, (run: string, at: number, all: string) =>
      /^["%]?$/.test(all.charAt(at + run.length)) ? run + run : run,
    )
    .replaceAll('"', '""')
    .replaceAll("%", '"^%"')
  return `"${inner}"`
}

/** One argument for the shell a check's command runs in on this platform (`shellArgv`). */
const quoteFor = (platform: NodeJS.Platform) => (platform === "win32" ? cmdQuote : shellQuote)

/** Expand safe placeholders (`{component}`, `{out}`, `{since}`, `{base}`, `{worktree}`, `{param:<id>}`). */
export function expandCommandTemplate(
  template: string,
  vars: {
    component?: string
    out: string
    since?: string
    base?: string
    worktree: string
    params?: Readonly<Record<string, string | boolean | number>>
  },
  platform: NodeJS.Platform = process.platform,
): string {
  const quote = quoteFor(platform)
  const map: Record<string, string> = {
    component: vars.component ?? "",
    out: vars.out,
    since: vars.since ?? vars.base ?? "HEAD",
    base: vars.base ?? "HEAD",
    worktree: vars.worktree,
  }
  return template.replace(/\{([a-z]+(?::[A-Za-z0-9._-]+)?)\}/g, (full, key: string) => {
    if (key.startsWith("param:")) {
      const paramName = key.slice("param:".length)
      const val = ownValue(vars.params, paramName)
      return quote(val === undefined ? "" : String(val))
    }
    if (Object.hasOwn(map, key)) return quote(map[key] ?? "")
    return full
  })
}

/** The process a check's command starts: the platform's shell with the command as one line. */
export function shellArgv(
  input: CommandLineInput,
  outFile: string,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const command = expandCommandTemplate(
    input.command,
    {
      component: input.componentDir,
      out: outFile,
      since: input.since,
      base: input.base,
      worktree: input.repoRoot,
      params: input.params,
    },
    platform,
  )
  return platform === "win32"
    ? ["cmd", "/d", "/s", "/c", `"${command}"`]
    : ["/bin/sh", "-c", command]
}
