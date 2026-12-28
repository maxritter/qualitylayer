// `share key`, `share links` and `share delete`: what Settings, Sharing does, by command. A command
// deletes only links this computer made; the App also lists those of other computers.

import { removeAccountKey, saveAccountKey, testAccountKey } from "../../core/share/account-key.ts"
import { isLinkShow, LINK_SHOWS } from "../../core/share/link-list.ts"
import type { SharedLink } from "../../core/share/types.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { deleteLink, idIn, keyState, linksHere, listLinks } from "../../server/share-links.ts"
import { hiddenLine } from "../hidden-line.ts"
import { stdinBytes } from "./next.ts"
import { strictArgs } from "./shared.ts"

const SHOWS = LINK_SHOWS.filter((show) => show !== "far").join("|")
const KEY_USAGE = "qualitylayer share key [--stdin | test | remove]"
const LINKS_USAGE = `qualitylayer share links [<words>] [--show ${SHOWS}] [--page <n>]`
const DELETE_USAGE = "qualitylayer share delete <address>..."
export const SHARE_USAGE = [KEY_USAGE, LINKS_USAGE, DELETE_USAGE].join("\n  ")

const bad = (message: string): Result<never> => err({ code: "bad_args", message })
const usage = (line: string) => bad(`usage: ${line}`)
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`

/** What the person types or pastes, and the pipe an agent uses; never an argument, which others see. */
export type KeyInput = {
  terminal: boolean
  typed: (prompt: string) => Promise<string | null>
  piped: () => Promise<Uint8Array>
}
const INPUT: KeyInput = {
  terminal: process.stdin.isTTY === true && process.stderr.isTTY === true,
  typed: hiddenLine,
  piped: stdinBytes,
}

const NO_KEY =
  "No ShipStatic key. Links end after about three days and cannot be deleted. The person makes a free key at https://my.shipstatic.com/api-key and enters it with `qualitylayer share key` in their own terminal, or in Settings, Sharing."

async function showKey(ctx: Ctx): Promise<Result<unknown>> {
  const { key, problem } = await keyState(ctx)
  return ok({ key, message: problem ?? (key === null ? NO_KEY : "New links can be deleted.") })
}

async function saveKey(ctx: Ctx, typed: string | null): Promise<Result<unknown>> {
  if (!typed?.trim()) return bad("No key was entered, so nothing changed.")
  const saved = await saveAccountKey(ctx, typed)
  if (!saved.ok) return saved
  return ok({
    ...saved.data,
    message:
      "Saved. Anyone using QualityLayer on this computer can manage this account's links, also those made elsewhere. The key is in a file only your user can read.",
  })
}

async function removeKey(ctx: Ctx): Promise<Result<unknown>> {
  await removeAccountKey(ctx)
  const { noEnd } = await keyState(ctx)
  const left =
    noEnd === 0
      ? ""
      : ` ${count(noEnd, "link")} without an end ${noEnd === 1 ? "stays" : "stay"} online and can now only be deleted at ShipStatic.`
  return ok({ key: null, message: `The key is removed.${left}` })
}

async function pipedKey(ctx: Ctx, input: KeyInput): Promise<Result<unknown>> {
  return saveKey(ctx, new TextDecoder().decode(await input.piped()))
}
async function askedKey(ctx: Ctx, { terminal, typed }: KeyInput): Promise<Result<unknown>> {
  if (!terminal) return showKey(ctx)
  return saveKey(ctx, await typed("ShipStatic key (ship-…, not shown while you type): "))
}

const KEY_WAYS = new Map<string, (ctx: Ctx, input: KeyInput) => Promise<Result<unknown>>>([
  ["", askedKey],
  ["--stdin", pipedKey],
  ["test", testAccountKey],
  ["remove", removeKey],
])

/** What follows `key` is one of these words; anything else could be the key itself, so it is not repeated. */
async function keyCmd(ctx: Ctx, args: string[], input: KeyInput): Promise<Result<unknown>> {
  const way = args.length > 1 ? undefined : KEY_WAYS.get(args[0] ?? "")
  return way ? way(ctx, input) : usage(KEY_USAGE)
}

const day = (at: number | null) => (at === null ? null : new Date(at).toISOString())

const shown = ({ id, url, title, projectName, kind, round, at, ends, ...link }: SharedLink) => ({
  ...{ id, url, title, project: projectName, kind, version: round },
  ...{ made: day(at), ends: day(ends), locked: link.locked, deletable: link.deletable },
  ...(link.deleting ? { deleting: true } : {}),
})

/** Shared pages one reply holds, with all their links. */
const PAGE = 20

async function linksCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const asked = strictArgs(args, LINKS_USAGE, { values: ["show", "page"], max: 20 })
  if (!asked.ok) return asked
  const { show = "all", page = "1" } = asked.data.values
  if (!isLinkShow(show) || show === "far" || !/^[1-9]\d{0,4}$/.test(page)) return usage(LINKS_USAGE)
  const query = asked.data.words.join(" ")
  const at = Number(page)
  const { key, links, matched, total } = await listLinks(ctx, {
    ...{ show, query, page: at - 1, size: PAGE },
  })
  const pages = Math.max(1, Math.ceil(matched.pages / PAGE))
  return ok({
    key,
    links: links.map(shown),
    ...{ matched: matched.links, total: total.links, page: at, pages },
    message: `${count(matched.links, "link")} on ${count(matched.pages, "shared page")}${at < pages ? `; --page ${at + 1} shows more` : ""}. ${key ? "`qualitylayer share delete <id>` deletes one that is deletable." : "Deleting needs the person's ShipStatic key."}`,
  })
}

type Outcome = {
  deleted: string[]
  /** ShipStatic took it, and the address was still open. */
  closing: string[]
  failed: { id: string; why: string }[]
  /** Not tried any more. */
  untouched: string[]
}

/** One after the other; a stop or a key nobody accepts leaves the rest as it is. */
async function deleteEach(ctx: Ctx, ids: string[], stopped: () => boolean): Promise<Outcome> {
  const out: Outcome = { deleted: [], closing: [], failed: [], untouched: [] }
  let over = false
  for (const [at, id] of ids.entries()) {
    if (ids.length > 1 && process.stderr.isTTY && !over && !stopped())
      process.stderr.write(`Deleting ${at + 1} of ${ids.length}\n`)
    if (over || stopped()) {
      out.untouched.push(id)
      continue
    }
    const answer = await deleteLink(ctx, { id, several: ids.length > 1 })
    if (answer.ok) (answer.data.gone ? out.deleted : out.closing).push(id)
    else {
      out.failed.push({ id, why: answer.error.message })
      over = answer.error.code === "share_refused" && answer.error.reason === "key"
    }
  }
  return out
}

/** Other links of the same pages that still open. */
function stillLive(before: SharedLink[], after: SharedLink[], ids: string[]): string[] {
  const pages = new Set(before.filter(({ id }) => ids.includes(id)).map(({ page }) => page))
  return after.filter((link) => pages.has(link.page) && !link.deleting).map(({ id }) => id)
}

function outcomeWords({ deleted, closing, failed, untouched }: Outcome, live: string[]): string {
  const said: [number, string][] = [
    [deleted.length, `${count(deleted.length, "link")} deleted, no longer opening`],
    [
      closing.length,
      `${count(closing.length, "link")} deleted that may still open for a few minutes`,
    ],
    [failed.length, `${count(failed.length, "link")} not deleted`],
    [untouched.length, `${count(untouched.length, "link")} not tried`],
    [live.length, `${count(live.length, "other link")} of the same pages still open`],
  ]
  return `${said.flatMap(([n, words]) => (n > 0 ? [words] : [])).join("; ")}.`
}

/** Ctrl-C ends the run after the link it is at, and the reply says what became of each. */
async function untilStopped<T>(run: (stopped: () => boolean) => Promise<T>): Promise<T> {
  let stop = false
  const onInt = () => {
    stop = true
  }
  process.once("SIGINT", onInt)
  try {
    return await run(() => stop)
  } finally {
    process.off("SIGINT", onInt)
  }
}

async function deleteCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  if (args.length === 0 || args.some((arg) => arg.startsWith("-"))) return usage(DELETE_USAGE)
  const ids = args.map(idIn)
  const wrong = args.find((_, at) => ids[at] === null)
  if (wrong !== undefined)
    return bad(
      `"${wrong}" is not the address of a shared link. \`qualitylayer share links\` lists them.`,
    )
  const wanted = [...new Set(ids.filter((id) => id !== null))]
  const before = await linksHere(ctx)
  const outcome = await untilStopped((stopped) => deleteEach(ctx, wanted, stopped))
  const live = stillLive(before, await linksHere(ctx), wanted)
  const [first] = outcome.failed
  if (first && outcome.deleted.length + outcome.closing.length === 0)
    return bad(`Nothing was deleted. ${first.why}`)
  return ok({ ...outcome, still_live: live, message: outcomeWords(outcome, live) })
}

export async function shareCmd(
  ctx: Ctx,
  [sub = "", ...args]: string[],
  input: KeyInput = INPUT,
): Promise<Result<unknown>> {
  if (sub === "key") return keyCmd(ctx, args, input)
  if (sub === "links") return linksCmd(ctx, args)
  return sub === "delete" ? deleteCmd(ctx, args) : usage(SHARE_USAGE)
}
