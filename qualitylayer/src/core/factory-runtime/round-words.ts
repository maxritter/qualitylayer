// What a round's agent writes itself: the words it publishes, and the commands of the person's it names.

import { resolve } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { ownValue } from "../own-value.ts"
import { quotedBlock } from "../quoted.ts"
import { tailOf } from "../ship/pr-watch-github.ts"
import { runBounded } from "./bounded-process.ts"
import type { RoundLimits } from "./round-contract.ts"
import { Refusal } from "./round-forge.ts"
import { BORROWING } from "./round-frozen.ts"

const MAX_TEXT = 20_000
const COMMAND_MS = 5 * 60_000

/** Text to publish: words, no control characters, of a sane length. */
export function wordsOf(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "")
    throw new Refusal("The text is missing, or not in quotes.")
  if (value.length > MAX_TEXT) throw new Refusal("The text is too long.")
  if (/[^\P{Cc}\n\t]/u.test(value)) throw new Refusal("The text holds control characters.")
  return value.trim()
}

export function numberOf(value: unknown, what: string): number {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value
  throw new Refusal(`The ${what} is not a number.`)
}

/** How many words a command takes: its highest {1} to {9}. */
export const wordCount = (line: string): number =>
  Math.max(0, ...[...line.matchAll(/\{([1-9])\}/g)].map(([, n]) => Number(n)))

/** A named command as the program and arguments it starts: no shell reads it, so no word can add to it. */
function commandOf(ctx: Ctx, limits: RoundLimits, name: unknown, args: unknown): string[] {
  const written = typeof name === "string" ? ownValue(limits.commands, name) : undefined
  if (written === undefined)
    throw new Refusal(`The commands here are: ${Object.keys(limits.commands).join(", ")}.`)
  const line = ctx.env.command?.(written) ?? written
  if (/[|&;<>`$]/.test(line))
    throw new Refusal(`${name} needs a shell, and none runs here; its line belongs in a script.`)
  const words = Array.isArray(args) ? args : []
  if (words.length !== wordCount(line))
    throw new Refusal(`${name} takes ${wordCount(line)} words, not ${words.length}.`)
  if (
    !words.every(
      (word) => /^[A-Za-z0-9][\w.,:@#+/-]*$/.test(String(word)) && !String(word).includes(".."),
    )
  )
    throw new Refusal("The words of a command are plain: letters, digits and . , : @ # + / - _.")
  const parts = line.match(/(?:[^\s"']|"[^"]*"|'[^']*')+/g) ?? []
  return parts.map((part) =>
    part.replace(/["']/g, "").replace(/\{([1-9])\}/g, (_, n) => String(words[Number(n) - 1])),
  )
}

/** The person's own environment, as their commands need it. */
const personEnv = (ctx: Ctx): Record<string, string> =>
  Object.fromEntries(
    [...Object.keys(process.env), ...Object.keys(BORROWING)].flatMap((key) => {
      const value = ctx.env.get(key)
      return value === undefined ? [] : [[key, value]]
    }),
  )

/** `going` is called when nothing is left to refuse, right before it starts. */
export async function runCommand(
  { ctx, root, limits }: { ctx: Ctx; root: string; limits: RoundLimits },
  asked: Record<string, unknown>,
  going: () => void,
): Promise<{ ok: boolean; text: string }> {
  const [program = "", ...args] = commandOf(ctx, limits, asked.name, asked.args)
  const path = program.includes("/")
    ? resolve(root, program)
    : Bun.which(program, { PATH: ctx.env.get("PATH") ?? "" })
  if (path === null) throw new Refusal(`${program} is not installed here.`)
  const options = { cwd: root, env: personEnv(ctx), timeoutMs: COMMAND_MS }
  going()
  const ran = await runBounded([path, ...args], options)
  const said = quotedBlock(tailOf(`${ran.stdout}\n${ran.stderr}`, 400, 20_000))
  const ended = ran.timedOut
    ? "It took too long and was stopped."
    : `It ended with ${ran.exitCode}.`
  return { ok: ran.exitCode === 0 && !ran.timedOut, text: `${ended}\n${said}`.trim() }
}
