// A recorded proof as a person reads it. The record itself stays as it ran, under Files.

const BLOCKS =
  "address|article|aside|body|br|dd|div|dl|dt|fieldset|footer|form|h[1-6]|head|header|hr|html|li|link|main|meta|nav|ol|option|p|section|select|table|tbody|thead|title|tr|ul"
const INLINE = "a|b|button|code|em|i|img|input|label|small|span|strong|svg|path|td|textarea|th|time"
const HIDDEN = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>|<!--[\s\S]*?-->|<!doctype[^>]*>/gi
const BLOCK_TAG = new RegExp(`</?(?:${BLOCKS})(?:\\s[^<>]*)?/?>`, "g")
const INLINE_TAGS = new RegExp(`(?:</?(?:${INLINE})(?:\\s[^<>]*)?/?>)+`, "g")
const CLOSED = new RegExp(`</(?:${BLOCKS}|${INLINE})>`)
const ENTITIES: Readonly<Record<string, string>> = {
  "&nbsp;": " ",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&amp;": "&",
}

/** HTML in an output reads as the words the page shows, an element a line. */
function withoutHtml(text: string): string {
  if (!CLOSED.test(text)) return text
  return text
    .replace(HIDDEN, "")
    .replace(BLOCK_TAG, "\n")
    .replace(INLINE_TAGS, (tags) => (tags.indexOf("<", 1) > 0 ? " " : ""))
    .replace(/&(?:nbsp|lt|gt|quot|#39|amp);/g, (entity) => ENTITIES[entity] ?? entity)
    .split("\n")
    .map((line) => line.trimEnd().replace(/^ (?=\S)/, ""))
    .filter((line) => line !== "")
    .join("\n")
}

/** Paths in the project from its folder on; a scratch file by its name; the home folder as `~`. */
export function shortPaths(text: string, checkout: string | undefined): string {
  const root = checkout?.replace(/(?<!\/)\/+$/, "").replace(/^\/private(?=\/)/, "")
  const project = root?.replace(/[^\w/]/g, "\\$&")
  const inside = project
    ? text.replace(
        new RegExp(`(?<![\\w.-])(?:/private)?${project}(?:(/)|(?![\\w.-]))`, "g"),
        (_, below) => (below ? "" : "."),
      )
    : text
  return inside
    .replace(
      /(?<![\w.:/])(?:\/private)?\/(?:tmp|var\/folders)\/(?:[^\s"'`:;,()<>/]+\/)*([^\s"'`:;,()<>/]+)/g,
      "$1",
    )
    .replace(/(?<![\w.:/])\/(?:Users|home)\/[^\s"'`:;,()<>/]+(?=\/)/g, "~")
}

export const readableOutput = (text: string, checkout: string | undefined): string =>
  shortPaths(withoutHtml(text), checkout)
