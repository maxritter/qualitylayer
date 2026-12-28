// licence status | activate <key> | activate --key-env ENV | activate --key-stdin | refresh | deactivate | portal
// None of these is gated: a machine without a licence must be able to get one.

import { activate, deactivate, status, verify } from "#licence"
import type { LicenceStatus } from "../../core/licensing-client/contract.ts"
import { machineIdentity, NO_MACHINE_ID } from "../../core/licensing-client/identity.ts"
import { ADD_UPDATES_URL, PORTAL_URL, TRIAL_DAYS } from "../../core/licensing-client/links.ts"
import { dayOf } from "../../core/update/release-dates.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { openInBrowser } from "../browser.ts"
import { licenceLines } from "../plain-lines.ts"

const badArgs = (message: string) => err({ code: "bad_args", message })

async function readStdin(): Promise<string> {
  return process.stdin.isTTY ? "" : await Bun.stdin.text()
}

/**
 * `activate --key-stdin`: the key arrives on standard input, so it is in no argument list and in no
 * variable, and it is stored as a typed key is. This is how another computer activates this one
 * over ssh.
 */
async function activateFromStdin(
  ctx: Ctx,
  rest: string[],
  stdin: () => Promise<string>,
): Promise<Result<unknown>> {
  if (rest.some((arg) => arg !== "--key-stdin"))
    return badArgs("--key-stdin is the key's one source: give no key and no --key-env beside it")
  const key = (await stdin()).trim()
  if (key === "") return badArgs("standard input was empty: pipe the licence key into the command")
  if (/[\r\n]/.test(key)) return badArgs("standard input must hold the licence key on one line")
  const activated = await activate(ctx, key, undefined, { stored: true })
  if (!activated.ok) return activated
  return ok({ ...activated.data, message: `Activated: ${activated.data.tier}.` })
}

/** `activate <key>` and `activate --key-env ENV_NAME`. */
async function activateTyped(ctx: Ctx, rest: string[]): Promise<Result<unknown>> {
  const position = rest.indexOf("--key-env")
  const keyEnv = position >= 0 ? rest[position + 1] : undefined
  if (position >= 0 && (keyEnv === undefined || !/^[A-Z_][A-Z0-9_]{0,80}$/.test(keyEnv)))
    return badArgs("--key-env needs an environment variable name")
  const key = keyEnv !== undefined ? (ctx.env.get(keyEnv) ?? "") : (rest[0] ?? "")
  if (keyEnv !== undefined && key.trim() === "")
    return badArgs(`Set ${keyEnv} before activating; its value is never stored.`)
  const activated = await activate(ctx, key, undefined, { keyEnv })
  if (!activated.ok) return activated
  return ok({ ...activated.data, message: `Activated: ${activated.data.tier}.` })
}

/** What a licence bought once says about its updates; empty for every other one. */
function updatesLine({ updates }: LicenceStatus): string {
  if (!updates) return ""
  const day = dayOf(updates.until)
  if (!updates.covered)
    return ` This version came out after your updates ended on ${day}. Add a year of updates: ${ADD_UPDATES_URL}`
  return updates.until < Date.now()
    ? ` Your updates ended on ${day}; this version keeps working.`
    : ` Updates until ${day}.`
}

/** Asks qualitylayer.dev now: after another year of updates was bought, or a plan renewed. */
async function licenceRefresh(ctx: Ctx): Promise<Result<unknown>> {
  const checked = await verify(ctx, { now: true })
  return checked.ok ? licenceStatus(ctx) : checked
}

/** Why no trial has started where the computer has no ID of its own, as `next` says it; empty elsewhere. */
async function noTrialYet(ctx: Ctx, state: LicenceStatus["state"]): Promise<string> {
  if (state !== "missing" && state !== "trial_expired") return ""
  return (await machineIdentity.hasOwnId(ctx.fs)) ? "" : `${NO_MACHINE_ID} `
}

async function licenceStatus(ctx: Ctx): Promise<Result<unknown>> {
  const info = await status(ctx)
  let message: string
  if (info.newTrial) {
    message = `Your new ${TRIAL_DAYS}-day trial is ready; it starts when you open the App or run qualitylayer licence refresh.`
  } else if (info.state !== "active") {
    const start = await noTrialYet(ctx, info.state)
    message = `Not licensed (${info.state.replaceAll("_", " ")}). ${start}Licences: ${info.buy}`
  } else if (info.tier === "trial") {
    message = `Trial: ${info.daysLeft} day(s) left. Licences: ${info.buy}`
  } else {
    message = `Licensed (${info.tier})${info.email !== "" ? ` to ${info.email}` : ""}.${updatesLine(info)}`
  }
  const data = { ...info, message }
  return { ok: true, data, terminalText: licenceLines(data) }
}

async function licenceDeactivate(ctx: Ctx): Promise<Result<unknown>> {
  const done = await deactivate(ctx)
  if (!done.ok) return done
  return ok({ ...done.data, message: "This machine's activation was released." })
}

async function licencePortal(ctx: Ctx, rest: string[]): Promise<Result<unknown>> {
  // Without a browser to open, the address below is enough.
  if (!rest.includes("--no-open")) await openInBrowser(ctx.env, PORTAL_URL)
  return ok({ url: PORTAL_URL, message: `Your billing account: ${PORTAL_URL}` })
}

type Sub = (ctx: Ctx, rest: string[], stdin: () => Promise<string>) => Promise<Result<unknown>>

const SUBS = new Map<string, Sub>([
  ["status", licenceStatus],
  [
    "activate",
    (ctx, rest, stdin) =>
      rest.includes("--key-stdin") ? activateFromStdin(ctx, rest, stdin) : activateTyped(ctx, rest),
  ],
  ["deactivate", licenceDeactivate],
  ["refresh", licenceRefresh],
  ["portal", licencePortal],
])

export async function licenceCmd(
  ctx: Ctx,
  args: string[],
  stdin: () => Promise<string> = readStdin,
): Promise<Result<unknown>> {
  const [sub = "status", ...rest] = args
  const run = SUBS.get(sub)
  if (run) return run(ctx, rest, stdin)
  return err({
    code: "bad_args",
    message:
      "usage: qualitylayer licence status | activate <key> | activate --key-env ENV_NAME | activate --key-stdin | refresh | deactivate | portal",
  })
}
