// What proves a Done means point: a test (any check that runs), a screenshot, or the person. The Plan
// says it in the words that open the point's sentence, `By a screenshot: the empty list says so.`; a
// Plan without them promises no kind. Pure text, for the App's pages too.

export type ProofKind = "test" | "screenshot" | "you"

/** The words that open a sentence, up to their colon; a file they name may hold a dot. */
const OPENING = /^(?:proven |shown )?by ((?:[^:.]|\.(?=\S)){1,60}):\s*/i
/** Words that say no more than the marks do. */
const MARK_ONLY =
  /^(?:(?:,|and|an?|the|you|person|user|tests?|checks?|scripts?|screenshots?|pictures?|recordings?)\s*)+$/i
const KIND_WORDS: readonly [ProofKind, RegExp][] = [
  ["you", /^(?:you|the person|the user)\b/i],
  ["screenshot", /\b(?:screenshots?|pictures?|recordings?|videos?)\b/i],
  ["test", /\b(?:tests?|checks?|scripts?|benchmarks?|commands?)\b/i],
]

const kindOf = (words: string): ProofKind | undefined =>
  KIND_WORDS.find(([, named]) => named.test(words.trim()))?.[0]

/** The kinds a point's sentence promises, in the order written; none when it names none. */
export function promisedKinds(how: string): ProofKind[] {
  const words = OPENING.exec(how)?.[1] ?? ""
  const kinds = words.split(/,|\band\b/i).flatMap((part) => kindOf(part) ?? [])
  return [...new Set(kinds)]
}

const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

/** The sentence without the opening its mark already says; one that names more (which test) stays. */
export function withoutPromise(how: string): string {
  if (promisedKinds(how).length === 0 || !MARK_ONLY.test(OPENING.exec(how)?.[1] ?? "")) return how
  return sentence(how.replace(OPENING, ""))
}

const KIND_LABEL: Record<ProofKind, string> = {
  test: "Test",
  screenshot: "Screenshot",
  you: "You",
}
/** An opening longer than this says which test, not what kind: its kind's word stands for it. */
const LABEL_WORDS = 3

/** How a point is proven, in a word or two: the opening's own words (`Load test`), else its kinds. */
export function promisedLabel(how: string): string {
  const words = (OPENING.exec(how)?.[1] ?? "").replace(/`[^`]*`/g, "").replace(/\s+/g, " ")
  const kinds = promisedKinds(how)
  const own = words
    .split(/,|\band\b/i)
    .map((part) => part.trim().replace(/^(?:an?|the)\s+/i, ""))
    .filter((part) => part !== "")
    .map((part) => (kindOf(part) === "you" ? "you" : part))
  const short = own.length > 0 && own.every((part) => part.split(" ").length <= LABEL_WORDS)
  if (short) return sentence(own.join(" and "))
  return kinds.length > 0
    ? sentence(kinds.map((kind) => KIND_LABEL[kind].toLowerCase()).join(" and "))
    : "Check"
}

/** The evidence a verdict cites after its words. */
const CITED = / (?:[—–-] )?`(?:evidence|records)\/[^`]+`/g
const INSTEAD = /\b[Ii]nstead of ([^:.]{1,40}):\s*(\S.*?)(?=[.!?](?:\s+\P{Ll}|$)|$)/u

/** Why a point was proven another way than promised, `Instead of a screenshot: <why>.`; null when a record says nothing of it. */
export function insteadWords(text: string): string | null {
  const found = INSTEAD.exec(text.replace(CITED, ""))
  return found === null || kindOf(found[1] ?? "") === undefined
    ? null
    : `${sentence(found[2] ?? "")}.`
}
