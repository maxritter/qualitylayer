// A menu of the agent's own that the person opened in its terminal (/model, /login, /resume …). It has
// the keyboard: a message pasted there would search the list or pick an entry, so it waits.
//
// Such a menu ends in its key hints, where the composer's own footer stands otherwise. Read on real
// screens: Claude Code 2.1.355 and 2.1.356, Codex 0.179, Copilot 1.0.129 and Antigravity's sign-in. Pi and Oh My Pi
// print the same hints above their footer, as their source says. OpenCode's dialogs have "esc" at the end
// of their title, by its source. Cursor and Grok are read by the shared hints alone.

import type { NativeAgent } from "../agents/ids.ts"
import { terminalPermissionScreen } from "./permission-screen.ts"

/** "esc to cancel", "esc back", "esc to decline" as one hint of a row, never "esc to interrupt". */
const LEAVE =
  /(?:^|· ?| {2})esc(?:ape)?(?:\/ctrl\+c)? (?:to )?(?:go back|back|cancel|close|exit|decline)(?=$| ?·| {2})/
const NAVIGATE = /(?:↑\/↓|up\/down) (?:to )?navigate\b/
const OPENCODE_TITLE = /\S {3,}esc(?: {2,}|$)/
const LEFT_EDGE = /^[\s│┃|(]+/
const RIGHT_EDGE = /(?<![\s│┃|)])[\s│┃|)]+$/

/** Pi and Oh My Pi keep their status lines under a menu; everywhere else its hints end the screen. */
const HINT_ROWS: Partial<Record<NativeAgent, number>> = { pi: 8, "oh-my-pi": 8 }

/** A sign-in whose only hint is how to leave it. Elsewhere those words can stop a running turn. */
const LONE_HINT: readonly NativeAgent[] = ["claude-code", "pi", "oh-my-pi"]

/** Whether the bottom of the agent's screen shows a menu that takes what is typed. */
export function terminalMenuScreen(screen: string, agent: NativeAgent): boolean {
  const lines = screen.split(/\r?\n/)
  if (agent === "opencode" && lines.some((line) => OPENCODE_TITLE.test(line.trimEnd()))) return true
  const hints = lines
    .filter((line) => line.trim() !== "")
    .map((line) => line.replace(LEFT_EDGE, "").replace(RIGHT_EDGE, "").toLowerCase())
    .slice(-(HINT_ROWS[agent] ?? 3))
  return hints.some((row) =>
    row === "esc to cancel" ? LONE_HINT.includes(agent) : LEAVE.test(row) || NAVIGATE.test(row),
  )
}

export type TerminalPrompt = "permission" | "menu"

/** What the agent's screen asks the person for, whose answer only the terminal takes. */
export function terminalPromptOf(
  screen: string,
  agent: NativeAgent | "other",
): TerminalPrompt | undefined {
  if (terminalPermissionScreen(screen)) return "permission"
  return agent !== "other" && terminalMenuScreen(screen, agent) ? "menu" : undefined
}

/** Observe output pauses only; idle terminals cause no reads or recurring timers. */
export function watchTerminalPrompt(watch: {
  read(): TerminalPrompt | undefined
  set(prompt: TerminalPrompt | undefined): void
  debounceMs?: number
}) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let shown: TerminalPrompt | undefined
  let ended = false
  return {
    changed() {
      if (ended || timer) return
      timer = setTimeout(() => {
        timer = undefined
        if (ended) return
        const next = watch.read()
        if (next !== shown) {
          shown = next
          watch.set(next)
        }
      }, watch.debounceMs ?? 700)
      timer.unref?.()
    },
    stop() {
      ended = true
      if (timer) clearTimeout(timer)
      timer = undefined
      if (shown) watch.set(undefined)
      shown = undefined
    },
  }
}
