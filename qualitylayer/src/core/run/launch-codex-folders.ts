import { holdsSequence, type PermissionLevel, type PermissionMode } from "./launch-permissions.ts"
import type { LaunchSpecInput } from "./launch-spec.ts"

/** Codex set to read only, or left to its own configuration, gets no folder from QualityLayer. */
function codexTakesFolders(
  input: Pick<LaunchSpecInput, "agentArgs">,
  perm: PermissionLevel,
  mode: PermissionMode | undefined,
): boolean {
  if (perm === "own" && !mode) return false
  const given = mode?.args ?? input.agentArgs ?? []
  return (
    !holdsSequence(given, ["-s", "read-only"]) && !holdsSequence(given, ["--sandbox", "read-only"])
  )
}

/** Takes the person's own `--add-dir <folder>` and `--add-dir=<folder>` out of the arguments. */
function takeAddDirs(args: string[], flag: string): string[] {
  const folders: string[] = []
  for (let at = 0; at < args.length; ) {
    const arg = args[at] as string
    const next = args[at + 1]
    if (arg.startsWith(`${flag}=`)) {
      folders.push(arg.slice(flag.length + 1))
      args.splice(at, 1)
    } else if (arg === flag && next !== undefined) {
      folders.push(next)
      args.splice(at, 2)
    } else at++
  }
  return folders
}

/**
 * Codex 0.179 refuses to resume with `--add-dir` ("Cannot confirm --add-dir in the current workspace
 * before resuming") and exits, also with one from the person's own launch arguments. Its config
 * grants the same folders, in one list: a second one would replace the first.
 */
function resumedCodexDirs(args: string[], flag: string, granted: readonly string[]): void {
  const folders = [...new Set([...takeAddDirs(args, flag), ...granted])]
  if (folders.length > 0)
    args.push("-c", `sandbox_workspace_write.writable_roots=${JSON.stringify(folders)}`)
}

/** Gives Codex the folders beside its checkout: as flags on a start, by config on a resume. */
export function codexFolderArgs(
  input: LaunchSpecInput,
  perm: PermissionLevel,
  mode: PermissionMode | undefined,
  args: string[],
  { flag, folders }: { flag: string; folders: readonly string[] },
): void {
  const granted = codexTakesFolders(input, perm, mode) ? folders : []
  if (input.resume) resumedCodexDirs(args, flag, granted)
  else for (const folder of granted) args.push(flag, folder)
}
