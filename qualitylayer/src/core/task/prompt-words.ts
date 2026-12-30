import { mentions } from "../run/names-in-words.ts"
import { trimEndCharacters } from "../text-boundaries.ts"

export const plain = (words: string) =>
  words
    .toLowerCase()
    .replace(/[‘’“”"'`]/g, "")
    .replace(/\s+/g, " ")
    .trim()

/**
 * A message without what is not the person's own: harness envelopes, a paste marked as another's,
 * and quoted lines (`> …`). `typed` also leaves out every paste, for an approval.
 */
export function ownWords(message: string, typed: boolean): string {
  const text = message
    .replace(
      /<(system-reminder|cross-session-message|task-notification|hc)\b[^>]*>[\s\S]*?<\/\1>/gi,
      "\n",
    )
    .replace(
      /<pasted_content\b[^>]*\borigin="(?!human")[^"]*"[^>]*>[\s\S]*?<\/pasted_content>/gi,
      "\n",
    )
  return (
    typed
      ? text.replace(/<pasted_content\b[^>]*>[\s\S]*?(?:<\/pasted_content>|$)/gi, "\n")
      : text.replace(/<\/?pasted_content\b[^>]*>/gi, "\n")
  )
    .split("\n")
    .filter((line) => !/^\s*>/.test(line))
    .join("\n")
}

/** Lower case, without quotation marks, `/ql` in front or extra spaces; line breaks stay. */
const lines = (words: string) =>
  words
    .replace(/^\s*[/$](?:ql|qualitylayer)\b[ \t]*/i, "")
    .toLowerCase()
    .replace(/[‘’“”"'`]/g, "")
    .replace(/[ \t\r]+/g, " ")
    .replace(/ ?\n\s*/g, "\n")
    .trim()

const LETTER = /[\p{L}\p{N}]/u
/** A word right before that turns the words around ("do not approve"). */
const NEGATED = /(?:^|[^\p{L}\p{N}])(?:not|no|never|dont|without|isnt|wont|cant|shouldnt|nor)\s*$/u
/** A plain yes in front of the words, as in "ok approve it". */
const YES = /(?:^|[\s,.!])(?:yes|yeah|yep|ok|okay|sure)[ \t]*$/
/** Where a clause starts: the message's start, a line, punctuation, a list mark or a plain yes. */
const OPENS = new RegExp(String.raw`(?:(?:^|\n|[.!?;:,(]|(?:^|\s)[-*•])[ \t]*$)|${YES.source}`)
/** Where it ends: the message's end, a line, punctuation, or the next numbered or bulleted item. */
const CLOSES = /^[ \t]*(?:$|\n|[.!?;:,)]|(?:\d+[.)]|[-*•])\s)/

/**
 * Whether `message` holds `quote` as the person's own words, case, quotation marks and spacing
 * aside: whole words, never right after a "not". A short quote (a number, "ok") must be a clause
 * of its own; a `strict` one (an approval, a gate's answer) must also be typed, not pasted.
 */
export function heldIn(message: string, quote: string, strict = false): boolean {
  const q = trimEndCharacters(lines(ownWords(quote, false)).replace(/\n/g, " "), ".!").trim()
  if (q === "") return false
  const clause = strict || q.length <= 2 || /^\d+$/.test(q)
  const said = lines(ownWords(message, strict))
  const flat = said.replace(/\n/g, " ")
  for (let at = flat.indexOf(q); at >= 0; at = flat.indexOf(q, at + 1)) {
    const before = said.slice(0, at)
    const after = said.slice(at + q.length)
    if (LETTER.test(q[0] ?? "") && LETTER.test(before.at(-1) ?? "")) continue
    if (LETTER.test(q.at(-1) ?? "") && LETTER.test(after[0] ?? "")) continue
    if (NEGATED.test(before.replace(YES, ""))) continue
    if (!clause || (OPENS.test(before) && CLOSES.test(after))) return true
  }
  return false
}

/** What ends a sentence: with a space after it, or by itself in a script that sets none. */
const ENDS = String.raw`(?:[.!;?]+(?=\s|$)|[。！；？｡।॥۔؟։።]+)`
/** The same without a question's mark, which is part of what was said and cannot be left off. */
const STATES = String.raw`(?:[.!;]+(?=\s|$)|[。！；｡।॥۔։።]+)`

/** Whether the words end as a question: asking about something is no request for it. */
export const asksBack = (words: string): boolean => /[?？؟]["'”’»」)\s]*$/.test(words)

const straight = (words: string) =>
  words.normalize("NFC").replace(/\r\n?/g, "\n").replace(/[‘’`]/g, "'").replace(/[“”]/g, '"')

/**
 * Whether `quote` is one or more whole sentences of the person's own in `message`, in any script:
 * no part of a sentence counts, nor what follows a colon ("never do this: …"), nor another's text
 * around it. Case, spacing and the form of quotation marks are overlooked. What the person pasted
 * counts only for an answer or a comment they gave elsewhere (`pasted`) and for words passed on in their
 * name (`passedOn`), which stand letter for letter and may follow a colon.
 */
export function saidInFull(
  message: string,
  given: string,
  { passedOn = false, pasted = passedOn }: { passedOn?: boolean; pasted?: boolean } = {},
): boolean {
  const read = passedOn ? (words: string) => words : straight
  const quote = pasted && !passedOn ? ownWords(given, false) : given
  const words = read(quote).trim().split(/\s+/)
  if (
    words[0] === "" ||
    ownWords(quote, false).trim().split(/\s+/).join(" ") !== quote.trim().split(/\s+/).join(" ")
  )
    return false
  const literal = words.map((word) => word.replace(/[.*+?^${}()|[\]\\/]/g, String.raw`\$&`))
  const line = pasted ? String.raw`(?:^|\n)` : String.raw`(?:^|(?<![:：]\s*)\n)`
  const colon = passedOn ? String.raw`|[:：]\s*["'“„«「]?` : ""
  const opens = String.raw`(?:${line}\s*(?:[/$](?:ql|qualitylayer)\s+)?(?:(?:[-*•]|\d+[.)])\s+)?|${ENDS}\s*${colon})`
  const own = words.at(-1) ?? ""
  const closes = /[.!?;:]$/.test(own)
    ? String.raw`(?=\s|$|["'”»」])`
    : /[。！；？｡।॥۔؟։።：]$/u.test(own)
      ? ""
      : String.raw`(?=[ \t]*(?:$|\n|${STATES}))`
  const whole = new RegExp(opens + literal.join(String.raw`\s+`) + closes, passedOn ? "u" : "iu")
  return whole.test(read(ownWords(message, !pasted)))
}

/** The words alone: no case, punctuation or spacing, which a dictation or an agent's quote sets its own way. */
const folded = (words: string) =>
  ownWords(words, false)
    .replace(/[‘’'`]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim()

/**
 * A message in its sentences. A line break alone, a colon and a number before a point end none, so
 * nothing a sentence says of its rest ("do not", "never do this:") can be left off.
 */
const SENTENCE = new RegExp(String.raw`(?<=${ENDS})(?<!\d\.)\s*|(?<![:：]\s*)\n\s*\n\s*`, "u")
const sentencesOf = (message: string): string[] =>
  ownWords(message, false)
    .replace(/\r\n?/g, "\n")
    .replace(/^\s*[/$](?:ql|qualitylayer)\b/i, "")
    .split(SENTENCE)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== "")

/** The words alone, or the sign alone where there are none. */
const bare = (words: string) => folded(words).normalize("NFC").toLowerCase() || words.trim()

/**
 * Whether `quote` is one or more whole sentences of the person's in `message`, typed or dictated, in
 * any language. What the words mean is the agent's to read; this only proves that they are theirs, and
 * that nothing was cut off them ("I do not approve" is no "approve").
 */
export function saidByThem(message: string, quote: string): boolean {
  const said = bare(ownWords(quote, false))
  if (said === "") return false
  const sentences = sentencesOf(message)
  return sentences.some((_, from) =>
    sentences.slice(from).some((_, more) => {
      const run = sentences.slice(from, from + more + 1).join(" ")
      return bare(run) === said
    }),
  )
}

/** The sentence of theirs that `quote` is only a part of; null when they never said it. */
export function sentenceAround(message: string, quote: string): string | null {
  const part = folded(quote)
  if (part === "") return null
  return sentencesOf(message).find((sentence) => mentions(folded(sentence), part)) ?? null
}

/** "1." or "1)" before Approve, as a gate lists its choices: Approve is always the first. */
const FIRST = String.raw`(?:(?:option\s+|choice\s+|number\s+|no\.?\s+|#)?1\s*[.):–—-]?\s+)?`

/**
 * A message that is nothing but "approve". It counts by itself, with no agent to read it; every other
 * way to say it is the agent's to understand (`gate decide approve --asked`).
 */
export function chatApproval(words: string): boolean {
  const first = words.trimStart().split("\n", 1)[0] ?? ""
  return new RegExp(String.raw`^(?:\/ql\s+)?${FIRST}(?:approve|approved)[\s.!,;:]*$`, "i").test(
    first,
  )
}

/** How the agent records the person's approval from its chat, at every gate. */
export const APPROVE_BY_WORDS = 'qualitylayer gate decide approve --asked "<their exact words>"'

/** How it records a change the person asks for there. */
export const CHANGES_BY_WORDS =
  'qualitylayer gate decide changes "<what should change>" --asked "<their exact words>"'

/** Why words are no answer to an approval by themselves. */
export const IN_OWN_WORDS = `These are the person's own words, none of the choices: read what they mean and record an approval with \`${APPROVE_BY_WORDS}\` or a change with \`${CHANGES_BY_WORDS}\`.`

/** What the agent goes by when it reads the person's words as their approval; wherever it is told how. */
export const GO_AHEAD =
  "Any clear go-ahead of theirs for what is shown now counts, in any words and language; an answer to a question, a wish for a change, a condition that is not met yet or a request for the pull request alone is none. When in doubt, ask them once."

/** What the CLI says when the words are not the person's: the one move the agent has. */
export const ASK_REFUSAL =
  "These words are not in a message the person typed in this chat since it was asked; do not quote again: ask them to answer in the App and run `qualitylayer next`."

/** What the CLI says when the words of an approval are not the person's, or older than what waits. */
export const NOT_SAID_HERE =
  "These words are not in a message the person typed in this chat, or in an answer they typed into your question dialog, since this began to wait for them; earlier words do not count. Quote a whole sentence of theirs, or the whole message, or ask them once to say it here or to decide in the QualityLayer App."

/** What the CLI says when a decision's words are no whole sentence of the person's, or an old one. */
export const NOT_THEIRS =
  "These are not whole sentences the person typed in this chat about this, or they said them too long ago. Quote a full sentence of theirs exactly (of a text they changed on a page, all of it), or ask them to say it here or do it in the QualityLayer App."

/**
 * What a message says about the turn it starts:
 *   harness   the harness wrote it (a helper reporting back, another session's message)
 *   stop      the person asks to stop or wait
 *   go        it names the workflow or tells the agent to go on
 *   question  the person only asks something, and asks for no work
 *   work      anything else: a request, an answer, a short go-ahead, a correction, in any language
 */
export type TurnWords = "harness" | "stop" | "go" | "question" | "work"

const HARNESS_MADE = /^\s*<(?:task-notification|agent-message|cross-session-message)\b/i
/** Any of `list` as whole words in a `plain` text. */
const phrases = (...list: string[]) =>
  new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${list.join("|")})(?![\p{L}\p{N}])`, "u")
const GO_ON = ["continue", "proceed", "resume", "go on", "go ahead", "keep going", "weiter"]
const GO = phrases(
  ...GO_ON,
  "qualitylayer",
  "/ql",
  String.raw`\$ql`,
  "ql (?:plan|verify|implement|next|build)",
  "finish",
  "still alive",
  "build start",
  "verify",
)
const HOLDS_BACK = phrases(`(?:do not|dont|nicht) (?:${GO_ON.join("|")})`, "hör auf")
const words = (list: string) => new Set(list.split(" "))
const LEADS_IN = words(
  "ok okay yes no please bitte hey now just you can should lets jetzt and then und dann",
)
const STOPS = words("stop stopp halt pause")
/** Often only an interjection ("wait, use tabs"): alone, or with what to wait for, these stop. */
const WAITS = words("wait warte")
const THEN = /\b(?:then|dann)\b/i
/** What may follow a stop word without making it another request ("stop here for now"). */
const STOP_TAIL = words(
  "here now there it this please for today me a moment minute second bit while working building the build work task agent agents immediately right away everything all hier jetzt bitte kurz mal sofort alles den die agenten",
)
const STOP_LATER = words("after before once until when nach bis sobald")
/** Whose word the agent waits for: "wait for me", "wait for my approval", "warte auf mich". */
const FOR_PERSON = /^(?:for (?:me|my)|auf (?:mich|meine[nr]?|mein))\b/
/** How a question that asks for no work opens. "Can you …?" asks for work. */
const ASKING = words(
  "what whats why how who where which is are am was were does do did has have ist sind war hat habt hast was warum wieso wie wer wo welche welcher",
)

/** The words of each clause, without what only leads in ("ok", "please"). */
const clausesOf = (own: string): string[][] =>
  lines(own)
    .split(/[\n.,;:!?–—]+|\s(?:and|then|und|dann)\s/)
    .map((clause) =>
      clause
        .replace(/\bhold (?:on|off)\b/, "wait")
        .split(/\s+/)
        .filter(Boolean),
    )
    .map((said) => {
      const at = said.findIndex((word) => !LEADS_IN.has(word))
      return at < 0 ? [] : said.slice(at)
    })
    .filter((said) => said.length > 0)

function asksToStop(own: string): boolean {
  const clauses = clausesOf(own)
  return clauses.some(([word = "", ...rest]) => {
    const tail = rest.every((next) => STOP_TAIL.has(next))
    const later = STOP_LATER.has(rest[0] ?? "") || FOR_PERSON.test(rest.join(" "))
    if (STOPS.has(word)) return tail || later
    // "Wait until I confirm" is a stop; "wait until the tests pass, then merge" is work.
    return WAITS.has(word) && (later ? !THEN.test(own) : tail && clauses.length === 1)
  })
}

/** Every sentence is a question that asks for no work. A message that also asks for work is work. */
/** Whether nothing but signs follows the last question mark. */
function endsAsking(said: string): boolean {
  const at = said.lastIndexOf("?")
  return at >= 0 && !/\w/.test(said.slice(at))
}

function onlyAsks(own: string): boolean {
  const sentences = lines(own)
    .split(/(?<=[.!?])\s+|\n/)
    .filter((sentence) => LETTER.test(sentence))
  return (
    sentences.length > 0 &&
    sentences.every((said) => endsAsking(said) && ASKING.has(said.split(/[^\p{L}]+/u)[0] ?? ""))
  )
}

export function turnWords(message: string): TurnWords {
  if (HARNESS_MADE.test(message)) return "harness"
  const own = ownWords(message, true)
  const said = plain(own)
  if (HOLDS_BACK.test(said) || asksToStop(own)) return "stop"
  if (onlyAsks(own)) return "question"
  return GO.test(said) ? "go" : "work"
}
