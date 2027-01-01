// The process tools the operating system ships, by their own paths: a program of the same name that
// stands earlier in PATH is never started.

import { existsSync } from "node:fs"

/** macOS and most Linux systems, a Linux system without /bin, and NixOS. */
const PS = ["/bin/ps", "/usr/bin/ps", "/run/current-system/sw/bin/ps"]

/** The system's `ps`, or null where it has none: then nothing is asked. */
export const systemPs = (): string | null => PS.find((path) => existsSync(path)) ?? null

/** macOS's `lsof`; Linux answers the same questions from /proc. */
export const MACOS_LSOF = "/usr/sbin/lsof"

/** What keeps a Mac awake while it runs. */
export const MACOS_CAFFEINATE = "/usr/bin/caffeinate"
