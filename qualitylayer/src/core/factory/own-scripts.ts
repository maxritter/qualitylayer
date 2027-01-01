// The scripts in a factory's own folder. A command names one as `scripts/size.sh`; it runs in the version
// the task started with, whatever lies in the folder by then. A path the folder does not hold is the
// repository's, as in every other command.

import { shellQuote } from "../shell.ts"

const SCRIPT = /(^|[\s;&|("'`=])(?:\.\/)?(scripts\/[\w.@+/-]+)/g

/** The `scripts/…` paths a command names, whoever they belong to. */
export const scriptPaths = (command: string): string[] =>
  [...command.matchAll(SCRIPT)].flatMap(([, , path]) => path ?? [])

/** The factory's own scripts among its pinned texts, when the command names one. */
export function ownScripts(
  command: string,
  texts: Readonly<Record<string, string>> = {},
): Record<string, string> | null {
  if (!scriptPaths(command).some((path) => Object.hasOwn(texts, path))) return null
  return Object.fromEntries(Object.entries(texts).filter(([path]) => path.startsWith("scripts/")))
}

/** The command with each script of the factory at the place it was put for this run. */
export function atFolder(
  command: string,
  scripts: Readonly<Record<string, string>>,
  folder: string,
): string {
  const place = /^[\w./:\\~-]+$/.test(folder) ? folder : shellQuote(folder)
  return command.replace(SCRIPT, (as, before: string, path: string) =>
    Object.hasOwn(scripts, path) ? `${before}${place}/${path}` : as,
  )
}
