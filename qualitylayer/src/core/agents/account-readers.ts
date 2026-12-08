// How each agent's status command answers, as `agents.json` names it in `account.reads`: the
// readers that turn one command's output into signed in (with the plan or provider count when the
// output names one), signed out, or unknown. A reader only reads what the command printed; it never
// runs anything, and an output it cannot read is `unknown`, never signed out.

import { latestRecordReading } from "../limits/codex-record.ts"
import {
  counted,
  hostLike,
  plain,
  planName,
  type Reader,
  record,
  SIGNED_OUT,
  said,
  shortPlan,
  signedIn,
  UNKNOWN,
} from "./account-reading.ts"

/** `claude auth status --json`: `loggedIn` and `subscriptionType`; it exits 1 when signed out and still prints the JSON. */
const claudeAuth: Reader = (output) => {
  let status: Record<string, unknown> | null = null
  try {
    status = record(JSON.parse(output.stdout))
  } catch {
    return UNKNOWN
  }
  if (typeof status?.loggedIn !== "boolean") return UNKNOWN
  return status.loggedIn ? signedIn(planName("Claude", status.subscriptionType)) : SIGNED_OUT
}

/**
 * `codex login status` prints "Logged in using ChatGPT" or "Not logged in" (to stderr, exit 1 when
 * signed out). The plan is the `plan_type` of the newest session record, which costs no process.
 */
const codexLogin: Reader = async (output, ctx) => {
  const text = said(output)
  if (/^[ \t]*Not logged in/im.test(text)) return SIGNED_OUT
  if (/Logged in using an API key/i.test(text)) return signedIn("API key")
  if (/Logged in using ChatGPT/i.test(text))
    return signedIn(planName("ChatGPT", (await latestRecordReading(ctx))?.plan))
  return /^[ \t]*Logged in/im.test(text) ? signedIn() : UNKNOWN
}

/**
 * `cursor-agent about` lists "User Email" ("Not logged in" when signed out) and "Subscription Tier".
 * Signed in needs an email row that is not "Not logged in". The JSON format of `status` and `about`
 * stops at a workspace trust question in any folder the person has not trusted, which the text
 * format does not ask.
 */
const cursorAbout: Reader = (output) => {
  const text = said(output)
  const email = text.match(/^User Email[ \t]+(\S.*)$/m)?.[1]?.trim()
  if (email === undefined) return UNKNOWN
  if (/^Not logged in/i.test(email)) return SIGNED_OUT
  const tier = shortPlan(text.match(/^Subscription Tier[ \t]+(\S.*)$/m)?.[1]?.trim())
  return signedIn(tier === undefined || /^unknown$/i.test(tier) ? undefined : `Cursor ${tier}`)
}

/** `grok models` starts with "You are logged in with grok.com." or "You are not authenticated." (exit 0 both ways). */
const grokModels: Reader = (output) => {
  const text = said(output)
  if (/You are not authenticated/i.test(text)) return SIGNED_OUT
  const how = text
    .match(/You are logged in with (\S.*)$/m)?.[1]
    ?.trimEnd()
    .replace(/\.$/, "")
  return how === undefined ? UNKNOWN : signedIn(hostLike(how))
}

/**
 * `agy models` lists "id<TAB>name" rows only when signed in; signed out it exits 1 and says
 * "Please sign in". Any other failure says nothing about the sign-in.
 */
const antigravityModels: Reader = (output) => {
  if (output.code !== 0) return /Please sign in/i.test(said(output)) ? SIGNED_OUT : UNKNOWN
  return output.stdout.split("\n").some((line) => /^\S+\t\S/.test(line)) ? signedIn() : UNKNOWN
}

/**
 * `pi --list-models` lists a row per model of every provider with credentials, or says none is
 * available. Both go to stdout; whatever it writes to stderr is not a provider row.
 */
const piModels: Reader = (output) => {
  const lines = plain(output.stdout)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
  if (lines.some((line) => /^No models available/i.test(line))) return counted(0)
  const [header, ...rows] = lines
  if (header === undefined || !/^provider\s+model\b/.test(header)) return UNKNOWN
  return counted(new Set(rows.map((row) => row.split(/\s+/)[0])).size)
}

const connected = (entry: unknown): boolean => {
  const connections = record(entry)?.connections
  return Array.isArray(connections) && connections.length > 0
}

/** `opencode auth list --standalone --format json`: one entry per provider, each with its connections. */
const opencodeAuth: Reader = (output) => {
  let providers: unknown
  try {
    providers = JSON.parse(output.stdout)
  } catch {
    return UNKNOWN
  }
  return Array.isArray(providers) ? counted(providers.filter(connected).length) : UNKNOWN
}

/** `omp models --json` returns `{ models: [{ provider, id, selector, ... }] }`. */
const ompModels: Reader = (output) => {
  if (output.code !== 0) return UNKNOWN
  try {
    const models = record(JSON.parse(output.stdout))?.models
    if (!Array.isArray(models)) return UNKNOWN
    const providers = new Set(
      models
        .map((entry) => record(entry)?.provider)
        .filter((provider): provider is string => typeof provider === "string" && provider !== ""),
    )
    return counted(providers.size)
  } catch {
    return UNKNOWN
  }
}

/** The readers `agents.json` names in each agent's `account.reads`. */
export const ACCOUNT_READERS: Record<string, Reader> = {
  "claude-auth": claudeAuth,
  "codex-login": codexLogin,
  "cursor-about": cursorAbout,
  "grok-models": grokModels,
  "antigravity-models": antigravityModels,
  "pi-models": piModels,
  "omp-models": ompModels,
  "opencode-auth": opencodeAuth,
}
