// Whether the person decided what a command does. At a terminal of their own the command itself says
// so. From an agent it takes their words: whole sentences they typed in that agent's own chat or its
// question dialog, lately, and about this very thing. Every command that decides, deletes, publishes or
// steers asks here.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { shellQuote } from "../shell.ts"
import { keyOf } from "../task/binding.ts"
import { observedTarget } from "../task/bound-target.ts"
import {
  asksBack,
  NOT_SAID_HERE,
  NOT_THEIRS,
  ownWords,
  saidByThem,
  saidInFull,
  sentenceAround,
} from "../task/prompt-words.ts"
import { userMessages } from "../task/session-proof.ts"
import { readSessionRecords } from "../task/session-proof-records.ts"
import { asObject, type UserMessageProof } from "../task/session-proof-types.ts"
import type { Subject } from "./asked-about.ts"
import { mentions, namesIt, ownNames, shortName } from "./names-in-words.ts"
import { readRun } from "./registry.ts"
import { type CallerSession, HELPER, refuse, sessionCaller, UNKNOWN } from "./session-caller.ts"
import { typedByApp } from "./typed-by-app.ts"

/** The person's words for one thing hold this long. */
const WORDS_HOLD_MS = 12 * 60 * 60 * 1000
/** And this long for what stays when the work at hand is done. */
const LASTING_HOLD_MS = 30 * 60 * 1000

export type Wish = {
  /** The person's words as the agent quotes them. */
  quote: string | undefined
  /** Ends "Only the person …". */
  what: string
  about?: Subject
  /** For what then runs without the person: the quote itself holds a word of each group, as `such` does. */
  says?: { each: readonly (readonly string[])[]; such: string }
  /** When the decision opened: only words from after it count, however long ago that was. */
  since?: number
  /** When the session it is about began: older words count only as the person's last message. */
  began?: number
  /** The words themselves are what the command passes on. */
  passedOn?: boolean
  /** The agent reads what the words mean: they need only be the person's, one or more whole sentences. */
  judged?: boolean
  /** The command as it was typed, without `--asked`, for the reply to a sentence quoted in part. */
  command?: string
  /** What it changes outlasts the task: only what they said in the last half hour counts. */
  lasting?: boolean
  /** It can be undone: a chat record that cannot be read does not stop it. */
  undoable?: boolean
  /** Only their latest message counts: what they said after it may mean something else. */
  latest?: boolean
  /** Words the person said about something else, which decide nothing here. */
  elsewhere?: (said: UserMessageProof) => boolean
}

/** `by` is null for the person at a terminal of their own; `at` is when they typed the words. */
export type PersonAsked = { by: CallerSession | null; at: number }

/** The person's message a decision rests on, and when they typed it. */
export type Said = { at: number; message: string }

/** The agent session that runs this command, or null for the person at a terminal of their own. */
export function whoDecides(ctx: Ctx, what: string): Result<CallerSession | null> {
  const caller = sessionCaller(ctx)
  if (!caller.ok || caller.data !== null || process.stdin.isTTY === true) return caller
  return refuse(`Only the person ${what}, at a terminal of their own or in the QualityLayer App.`)
}

export async function personAsked(ctx: Ctx, wish: Wish): Promise<Result<PersonAsked>> {
  const caller = whoDecides(ctx, wish.what)
  if (!caller.ok) return caller
  if (caller.data === null) return ok({ by: null, at: ctx.clock.now() })
  const asked = await askedInChat(ctx, caller.data, wish)
  return asked.ok ? ok({ by: caller.data, at: asked.data.at }) : asked
}

/** A Codex agent's own subagent: its first message is the lead's, not the person's. */
async function codexSubagent(ctx: Ctx, caller: CallerSession): Promise<boolean> {
  if (caller.agent !== "codex") return false
  const rows = await readSessionRecords(ctx, caller).catch(() => null)
  return asObject(asObject(rows?.[0]?.payload)?.source) !== null
}

/** Why the quote asks for nothing, or not for this, with words that would; null when it may count. */
function lacking(quote: string, { what, says }: Wish): string | null {
  const such = says ? ` They can type for example: ${says.such}` : ""
  if (quote === "")
    return `Only the person ${what}. Once they ask you to in this chat, run it again with --asked "<their exact words>".${such}`
  const holds = (names: readonly string[]) => names.some((name) => mentions(quote, name))
  return !says || says.each.every(holds)
    ? null
    : `These words do not say so. Only the person ${what}: ask them to say it in this chat.${such}`
}

/** What the person typed in the caller's own session that holds the words, or why nothing does. */
export async function askedInChat(
  ctx: Ctx,
  caller: CallerSession,
  wish: Wish,
): Promise<Result<Said>> {
  const quote = wish.quote?.trim() ?? ""
  const lacks = lacking(quote, wish)
  if (lacks !== null) return refuse(lacks)
  if (await codexSubagent(ctx, caller)) return refuse(HELPER)
  const since = wish.since ?? ctx.clock.now() - WORDS_HOLD_MS
  const messages = (await userMessages(ctx, caller, since)) ?? []
  if (messages.length === 0)
    return wish.undoable ? ok({ at: ctx.clock.now(), message: "" }) : refuse(UNKNOWN)
  return decidedBy(ctx, caller, messages, { ...wish, quote, since })
}

/** The message among these that decides, or why none does. */
async function decidedBy(
  ctx: Ctx,
  caller: CallerSession,
  messages: readonly (UserMessageProof | null)[],
  wish: Wish & { quote: string; since: number },
): Promise<Result<Said>> {
  const typed = typedSince(ctx, caller, messages, wish)
  const own = wish.latest ? typed.slice(0, 1) : typed
  const said = own.filter(holds(wish))
  if (said.length === 0) return refuse(notTheirs(wish, own))
  const lately = ctx.clock.now() - (wish.lasting ? LASTING_HOLD_MS : Number.POSITIVE_INFINITY)
  const counts = said.filter(({ recordedAt }) => recordedAt > lately)
  return counts.length > 0 ? aboutThis(ctx, caller, wish, counts) : refuse(TOO_LONG_AGO)
}

const TOO_LONG_AGO =
  "They said this more than half an hour ago, and this stays when the task is over. Ask them to say it again in this chat, or to change it in the QualityLayer App."

/** The whole sentence a quote was cut out of, ready to pass on once the agent has read it again. */
const readWhole = (sentence: string, command: string | undefined): string => {
  const asked = `--asked ${shellQuote(sentence)}`
  const again = command ? `\`qualitylayer ${command} ${asked}\`` : `run it again with \`${asked}\``
  return `They wrote: “${sentence}”. If that says so: ${again}`
}

function notTheirs(
  { quote, judged, what, command }: Wish & { quote: string },
  own: readonly UserMessageProof[],
): string {
  if (judged) {
    const [whole] = own.flatMap(({ prompt }) => sentenceAround(prompt, quote) ?? [])
    return whole === undefined ? NOT_SAID_HERE : readWhole(whole, command)
  }
  return asksBack(quote)
    ? `These words are a question, not a request. Only the person ${what}: ask them to say it in this chat.`
    : NOT_THEIRS
}

/** The person's own messages that are recent enough to decide this, newest first. */
function typedSince(
  ctx: Ctx,
  { session }: CallerSession,
  messages: readonly (UserMessageProof | null)[],
  { since, began = since, elsewhere }: Wish & { since: number },
): UserMessageProof[] {
  const appTyped = typedByApp(ctx.home, session)
  return messages
    .filter((entry, index) => index === messages.length - 1 || (entry?.recordedAt ?? 0) >= began)
    .flatMap((entry) => (entry !== null && entry.recordedAt > since ? [entry] : []))
    .filter(({ prompt }) => ownWords(prompt, false).trim() !== "" && !appTyped(prompt))
    .filter((entry) => !elsewhere?.(entry))
    .reverse()
}

/** Whether a message holds the quote as this wish needs it. */
const holds =
  ({ quote, passedOn, judged }: Wish & { quote: string }) =>
  ({ prompt }: UserMessageProof): boolean => {
    if (judged) return saidByThem(prompt, quote)
    // Asking about something is no request for it; a question can still be passed on.
    return (passedOn || !asksBack(quote)) && saidInFull(prompt, quote, { passedOn })
  }

/** The newest of these messages, when it is clear that the person means what the command acts on. */
async function aboutThis(
  ctx: Ctx,
  caller: CallerSession,
  { about, quote = "", undoable, judged }: Wish,
  said: readonly UserMessageProof[],
): Promise<Result<Said>> {
  const proof = (message: UserMessageProof | undefined) =>
    ok({ at: message?.recordedAt ?? 0, message: message?.prompt ?? "" })
  const newest = proof(said[0])
  if (about === undefined || (caller.run !== null && about.names.includes(caller.run)))
    return newest
  const { names: others, several, alike } = await about.others()
  const named = said.find(({ prompt }) => namesIt(prompt, about.names, others))
  if (named) return proof(named)
  // "The PR round" is enough where only one stands, for what can be undone.
  const short = undoable && alike ? shortName(about.names[0] ?? "") : null
  if (short !== null && !alike?.some((title) => mentions(title, short))) {
    const meant = said.find(({ prompt }) => mentions(prompt, short))
    if (meant) return proof(meant)
  }
  const own = await taskOfCaller(ctx, caller)
  // In a chat about this very task only the quoted sentence can say that it means another one, and at
  // a stop of the task nothing else waits.
  const works = own !== null && own === about.task
  const words = works ? [quote] : said.map(({ prompt }) => prompt)
  const another =
    !(works && judged && !undoable) && words.some((each) => namesIt(each, others, about.names))
  if (!another && (works || (own === null && !several))) return newest
  const names = ownNames(about.names, others).slice(0, 2).join(" or ")
  return refuse(
    `The person's words do not say that they mean this one. Ask them to name it in a message here: ${names}.`,
  )
}

/** The task the calling session works on; null for none, "" when that cannot be told. */
async function taskOfCaller(ctx: Ctx, { session, run }: CallerSession): Promise<string | null> {
  const record = run === null ? null : readRun(ctx.home, run)
  const own = record?.task ?? (record?.purpose.kind === "task" ? record.purpose.task : undefined)
  if (own !== undefined) return own
  const target = await observedTarget(ctx, keyOf(session))
  if (target.kind === "bound") return `${target.repo.id}~${target.slug}`
  return target.kind === "absent" ? null : ""
}
