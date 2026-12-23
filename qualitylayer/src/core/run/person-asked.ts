// Whether the person decided what a command does. At a terminal of their own the command itself says
// so. From an agent it takes their words: whole sentences they typed in that agent's own chat, lately,
// and about this very thing. Every command that decides, deletes, publishes or steers asks here.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { resolveRepo } from "../paths.ts"
import { isArchived } from "../task/archive.ts"
import { keyOf } from "../task/binding.ts"
import { observedTarget } from "../task/bound-target.ts"
import { asksBack, NOT_THEIRS, saidInFull } from "../task/prompt-words.ts"
import { userMessages } from "../task/session-proof.ts"
import { readSessionRecords } from "../task/session-proof-records.ts"
import { asObject, type UserMessageProof } from "../task/session-proof-types.ts"
import { isTerminal, listTasks, type Task } from "../task/store.ts"
import { readRun } from "./registry.ts"
import { type CallerSession, HELPER, refuse, sessionCaller, UNKNOWN } from "./session-caller.ts"
import { typedByApp } from "./typed-by-app.ts"

/** The person's words for one thing hold this long. */
const WORDS_HOLD_MS = 12 * 60 * 60 * 1000

/** What a decision is about, so that words about something else do not count for it. */
export type Subject = {
  /** The task it belongs to, as `<repo>~<slug>`: a session that works on it need not name it. */
  task: string | null
  /** What the person may call it, the plainest first: its title, its short name, its id. */
  names: readonly string[]
  /** The names of the others there are, and whether the words could mean one of them as well. */
  others: () => Promise<{ names: readonly string[]; several: boolean }>
}

export type Wish = {
  /** The person's words as the agent quotes them. */
  quote: string | undefined
  /** Ends "Only the person …". */
  what: string
  about?: Subject
  /** When the decision opened: only words from after it count, however long ago that was. */
  since?: number
  /** When the session it is about began: older words count only as the person's last message. */
  began?: number
  /** The words themselves are what the command passes on. */
  passedOn?: boolean
  /** It can be undone: a chat record that cannot be read does not stop it. */
  undoable?: boolean
}

/** `by` is null for the person at a terminal of their own; `at` is when they typed the words. */
export type PersonAsked = { by: CallerSession | null; at: number }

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

/** The message the person typed in the caller's own session that holds the words, or why none does. */
export async function askedInChat(
  ctx: Ctx,
  caller: CallerSession,
  wish: Wish,
): Promise<Result<{ at: number }>> {
  const quote = wish.quote?.trim() ?? ""
  if (quote === "")
    return refuse(
      `Only the person ${wish.what}. Once they ask you to in this chat, run it again with --asked "<their exact words>".`,
    )
  if (await codexSubagent(ctx, caller)) return refuse(HELPER)
  const messages = await userMessages(ctx, caller)
  if (!messages?.length) return wish.undoable ? ok({ at: ctx.clock.now() }) : refuse(UNKNOWN)
  const said = holding(ctx, caller, messages, { ...wish, quote })
  if (said.length > 0) return aboutThis(ctx, caller, wish, said)
  return refuse(
    asksBack(quote)
      ? `These words are a question, not a request. Only the person ${wish.what}: ask them to say it in this chat.`
      : NOT_THEIRS,
  )
}

/** The person's own messages that hold the quote and are recent enough, newest first. */
function holding(
  ctx: Ctx,
  { session }: CallerSession,
  messages: readonly (UserMessageProof | null)[],
  wish: Wish & { quote: string },
): UserMessageProof[] {
  const { quote, passedOn, since = ctx.clock.now() - WORDS_HOLD_MS, began = since } = wish
  // Asking about something is no request for it; a question can still be passed on.
  if (!passedOn && asksBack(quote)) return []
  const appTyped = typedByApp(ctx.home, session)
  return messages
    .filter((entry, index) => index === messages.length - 1 || (entry?.recordedAt ?? 0) >= began)
    .flatMap((entry) => (entry !== null && entry.recordedAt > since ? [entry] : []))
    .filter(({ prompt }) => !appTyped(prompt) && saidInFull(prompt, quote, { passedOn }))
    .reverse()
}

/** The newest of these messages, when it is clear that the person means what the command acts on. */
async function aboutThis(
  ctx: Ctx,
  caller: CallerSession,
  { about, quote = "" }: Wish,
  said: readonly UserMessageProof[],
): Promise<Result<{ at: number }>> {
  const newest = ok({ at: said[0]?.recordedAt ?? 0 })
  if (about === undefined || (caller.run !== null && about.names.includes(caller.run)))
    return newest
  const { names: others, several } = await about.others()
  const named = said.find(({ prompt }) => namesIt(prompt, about.names, others))
  if (named) return ok({ at: named.recordedAt })
  const own = await taskOfCaller(ctx, caller)
  // In a chat about this very task only the quoted sentence can say that it means another one.
  const works = own !== null && own === about.task
  const words = works ? [quote] : said.map(({ prompt }) => prompt)
  const another = words.some((each) => namesIt(each, others, about.names))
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

const plainName = (words: string) =>
  words
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’“”"'`]/g, "")
    .replace(/[\s_-]+/g, " ")
    .trim()

/** Whether the text holds the name, and not as a part of a longer Latin word. */
function holdsName(text: string, name: string): boolean {
  const joined = (left: string | undefined, right: string | undefined) =>
    /^[a-z0-9]{2}$/.test(`${left ?? ""}${right ?? ""}`)
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1))
    if (!joined(text[at - 1], name[0]) && !joined(name.at(-1), text[at + name.length])) return true
  return false
}

/** The names nothing else goes by. */
function ownNames(names: readonly string[], others: readonly string[]): string[] {
  const theirs = new Set(others.map(plainName))
  return names.filter((name) => plainName(name) !== "" && !theirs.has(plainName(name)))
}

/** Whether a message names this one: a longer name of another, or one they share, is not its name. */
export function namesIt(
  message: string,
  names: readonly string[],
  others: readonly string[],
): boolean {
  const own = ownNames(names, others).map(plainName)
  const text = others
    .map(plainName)
    .filter((name) => own.some((mine) => name.includes(mine)))
    .sort((a, b) => b.length - a.length)
    .reduce((left, name) => left.replaceAll(name, "\n"), plainName(message))
  return own.some((name) => holdsName(text, name))
}

const idOf = (task: Pick<Task, "repoId" | "slug">) => `${task.repoId}~${task.slug}`

export const taskNames = (task: Pick<Task, "repoId" | "slug" | "title">): string[] => [
  task.title,
  task.slug,
  // The date in front of a short name is nothing a person says.
  task.slug.replace(/^\d{4}-\d{2}-\d{2}-/, ""),
  idOf(task),
]

/** A task as what a decision is about; words could mean those of its project that stand as it does. */
export const aboutTask = (ctx: Ctx, task: Task): Subject => ({
  task: idOf(task),
  names: taskNames(task),
  others: async () => {
    const repo = await resolveRepo({ ...ctx, env: { ...ctx.env, cwd: () => task.repoRoot } })
    if (!repo.ok) return { names: [], several: false }
    const archived = await isArchived(ctx, task)
    const names: string[] = []
    let several = false
    for (const other of await listTasks(ctx, repo.data)) {
      if (other.slug === task.slug) continue
      names.push(...taskNames(other))
      several ||=
        isTerminal(other.stage) === isTerminal(task.stage) &&
        (await isArchived(ctx, other)) === archived
    }
    return { names, several }
  },
})
