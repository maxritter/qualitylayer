import { trimEdgeCharacters, trimEndCharacters } from "../text-boundaries.ts"

const TITLE_MAX = 60

const LEADING_ATTACHMENT =
  /^(?:(?:["'`‘“])(?:\/|[A-Za-z]:[\\/]|\\\\|file:\/\/)[^\r\n]*?["'`’”](?=\s|[-–—:]|$)|(?:\/|[A-Za-z]:[\\/]|\\\\|file:\/\/)[^\r\n]*?\.(?:png|jpe?g|gif|webp|avif|svg|pdf|txt|md|log|json|csv)(?=\s|$))\s*(?:[-–—:]\s*)?/i

export function slugify(words: string, maxLength = 40): string {
  const normalized = words.toLowerCase().replace(/[^a-z0-9]+/g, "-")
  const slug = trimEndCharacters(trimEdgeCharacters(normalized, "-").slice(0, maxLength), "-")
  return slug !== "" ? slug : "task"
}

// A separately delimited checkout/file and GitHub repository are request context, not the action.
function resourceContext(text: string): string | undefined {
  const prefix = /^(["'`‘“])?(?:\/|[A-Za-z]:[\\/]|\\\\|file:\/\/)/i.exec(text)
  if (!prefix) return undefined
  const lineEnd = text.search(/[\r\n]/)
  const repository =
    /https?:\/\/(?:www\.)?github\.com\/[a-z0-9_.-]+\/[a-z0-9_.-]+\/?(?:[?#][^ \t\r\n]*)?[ \t]+[-–—][ \t]+/iy
  for (const separator of text.matchAll(/(?<![ \t])[ \t]+[-–—][ \t]+(?=https?:\/\/)/gi)) {
    const at = separator.index
    if (lineEnd >= 0 && at > lineEnd) break
    if (at < prefix[0].length) continue
    if (prefix[1] && !/["'`’”]/.test(text.charAt(at - 1))) continue
    repository.lastIndex = at + separator[0].length
    if (repository.test(text)) return text.slice(repository.lastIndex).trim()
  }
  return undefined
}

function stripAttachments(words: string): { prose: string; attached: boolean } {
  let prose = words.slice(0, 8192).trim()
  let attached = false
  for (let count = 0; count < 8; count++) {
    const withoutLabel = prose.replace(/^\[Image\s*#?\d+\]\s*[-–—:]?\s*/i, "")
    const context = resourceContext(withoutLabel)
    const next =
      context && !/^["'`‘“]?(?:\/|[A-Za-z]:[\\/]|\\\\|file:\/\/|https?:\/\/)/i.test(context)
        ? context
        : withoutLabel.replace(LEADING_ATTACHMENT, "").trim()
    if (next === prose) break
    attached = true
    prose = next
  }
  return { prose: prose.replace(/\s+/g, " ").trim(), attached }
}

function provisionalTitle(words: string): string {
  let { prose, attached } = stripAttachments(words)
  let cleaned = attached
  for (let count = 0; count < 3; count++) {
    const next = prose
      .replace(/^(?:(?:hi|hey|hello)[,!:]|(?:yeah|okay|ok)[,!]?)\s+/i, "")
      .replace(
        /^(?:(?:i|we)\s+(?:would\s+(?:love|like)|want|need)\s+to|i['’]d\s+(?:love|like)\s+to|(?:can|could|would)\s+you(?:\s+please)?|please|ich\s+(?:würde\s+gerne|möchte(?:\s+gerne)?))\s+/i,
        "",
      )
    if (next === prose) break
    cleaned = true
    prose = next
  }
  const first = prose.match(/^(.+?[.!?])(?:\s|$)/)?.[1] ?? prose
  const subject = first.replace(/(?: with some ideas| for me|[,;]? please)[.!]?$/i, "").trim()
  cleaned ||= subject !== first
  const sentence = cleaned ? trimEndCharacters(subject, ".") : subject
  if (!sentence) return attached ? "Review attached files" : "New task"
  return cleaned ? sentence[0]?.toLocaleUpperCase() + sentence.slice(1) : sentence
}

function cutAtWord(text: string): string {
  const cut = text.slice(0, TITLE_MAX - 1)
  const space = cut.lastIndexOf(" ")
  return `${trimEndCharacters(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut, " ,;:.-")}…`
}

/**
 * The task's name in the sidebar, the README's heading and the slug. The agent
 * refines the provisional action/topic once it understands the scope. Explicit
 * names stay as supplied; the original request is always stored separately.
 */
export function taskTitle(words: string, given?: string): string {
  const named = (given ?? "").replace(/\s+/g, " ").trim()
  if (named !== "") return named.length <= TITLE_MAX ? named : cutAtWord(named)
  const sentence = provisionalTitle(words)
  return sentence.length <= TITLE_MAX ? sentence : cutAtWord(sentence)
}

/** The longest title a commit or a pull request takes from the request. */
const FULL_TITLE_MAX = 100

/**
 * A name the sidebar's width cut, as a commit or a pull request says it: the request's whole first
 * sentence, while that stays a title. Any other name stands as it is.
 */
export function titleInFull(title: string, request: string): string {
  if (!title.endsWith("…") || taskTitle(request) !== title) return title
  const sentence = trimEndCharacters(provisionalTitle(request), ".")
  return sentence.length <= FULL_TITLE_MAX ? sentence : title
}
