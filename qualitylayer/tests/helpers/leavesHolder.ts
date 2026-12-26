import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export type Holder = { path: string; pidFile: string }

/**
 * A command that leaves a background program in a session of its own, still holding the command's
 * output: ending the command's group never reaches it, so the pipe stays open for a minute.
 */
export function leavesHolder(dir: string, name: string, then: "exits" | "loops"): Holder {
  const path = join(dir, name)
  const pidFile = join(dir, `${name}.pid`)
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      `perl -MPOSIX -e 'setsid(); open(F, ">", $ARGV[0]); print F $$; close F; sleep 60' "${pidFile}" &`,
      `while [ ! -s "${pidFile}" ]; do sleep 0.05; done`,
      "echo 1.2.3",
      then === "exits" ? "exit 0" : "while :; do sleep 0.1; done",
    ].join("\n"),
  )
  chmodSync(path, 0o755)
  return { path, pidFile }
}

export const endHolder = ({ pidFile }: Holder) => {
  process.kill(Number(readFileSync(pidFile, "utf8")), "SIGKILL")
  rmSync(pidFile)
}
