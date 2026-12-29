// What never leaves this computer, taken out of every text that does: the marks that tie a page to
// repository files, the names of recorded pictures, the packer's notes and folders of this computer.

import type { Ctx } from "../../ctx.ts"
import { spansOf, withoutSpans } from "../spans.ts"
import { skipWhitespace } from "../text-boundaries.ts"

/**
 * ` data-ql-code="src/a.ts"`, and the same for a recorded picture's file name. The picture stays. A
 * browser also reads an attribute that stands right behind the one before it.
 */
const MARK = "data-ql-(?:code|evidence)"
const FILE_MARKS = new RegExp(
  String.raw`(?:\s|(?<=["'/]))${MARK}\s*=\s*(?:"[^"]*"|'[^']*'|\{[^}]{0,500}\}|[^\s"'>{]+)|\s${MARK}(?=[\s/>])`,
  "gi",
)
/** What the packer could not include, by file name: in a page, and in a style or a script. */
const PACK_NOTES = [
  { start: /<!--\s*ql:pack\b/, end: "-->" },
  { start: /\/\*\s*left out "/, end: "*/" },
]
const withoutPackNotes = (text: string): string =>
  PACK_NOTES.reduce((left, { start, end }) => withoutSpans(left, spansOf(left, start, end)), text)
/** The Library artifact a draft was made from: a name that means nothing elsewhere. */
function withoutDraftMark(text: string): string {
  const marks = spansOf(text, /<meta\s/i, ">").filter(({ from, to }) =>
    /\bql:draft-on\b/i.test(text.slice(from, to)),
  )
  return withoutSpans(
    text,
    marks.map(({ from, to }) => ({ from, to: skipWhitespace(text, to) })),
  )
}

/** What ends a path wherever it stands: in text, HTML, CSS or a script. */
const HARD = String.raw`\r\n"'\x60<>{}|`
/** Where a file ends, so the words after it are not taken for a folder's name. */
const FILE_END = String.raw`(?<!\.(?:[cm]?[jt]sx?|html?|css|json|md|txt|py|go|rs|rb|java|kt|swift|sh|sql|ya?ml|toml|log|csv|xml|svg|png|jpe?g|webp|gif|pdf)(?::\d+)*)`
/** The rest of a path after a known folder. A space, `(` or `&` counts while more of the path follows. */
const TAIL = [
  String.raw`(?:[^\s"'\x60<>()\[\]{},;&|]`,
  String.raw`${FILE_END}[ (&),](?=[^${HARD}\\/]{0,60}[\\/][\w.@])`,
  String.raw`${FILE_END}[ ](?=[^${HARD}\\/.,;:()]{0,60}\.[A-Za-z]\w{0,4}\b)`,
].join("|")
const REST = `${TAIL})*`
/** Anyone's home folder. `/home/` alone is also a web address, so it needs a folder people keep code in. */
const HOMES = [
  String.raw`(?<![\w.])\\?/Users\\?/[\w.-]+\\?/${REST}`,
  String.raw`(?<![\w.])\\?/home\\?/[\w.-]+\\?/(?:repos?|src|code|work|projects?|dev|\.)${REST}`,
  String.raw`\b[A-Za-z]:\\{1,2}Users\\{1,2}[\w.-]+\\${REST}`,
]
/** What stands where a folder of this computer was named. */
export const HERE = "[path]"

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
/** A folder as it is, and as JSON may write it: `\/`. */
const folder = (path: string) => literal(path).replaceAll("/", String.raw`\\?/`)

export type Cleaner = (text: string) => string

/** Takes folders of this computer out of a text: the person's home, QualityLayer's and `roots`. */
export function withoutFolders(ctx: Ctx, roots: readonly string[] = []): Cleaner {
  const known = [ctx.env.get("HOME"), ctx.env.get("USERPROFILE"), ctx.home, ...roots]
    .filter((path): path is string => path !== undefined && path.length > 4)
    .sort((a, b) => b.length - a.length)
    .map((path) => `${folder(path)}(?![\\w-])${REST}`)
  const folders = new RegExp([...known, ...HOMES].join("|"), "g")
  return (text) => text.replace(folders, HERE)
}

/** Without the mark; what stood beside it stays apart. */
export function withoutMarks(text: string): string {
  return text.replace(FILE_MARKS, (mark: string, at: number) =>
    /^\s/.test(mark) && /[^\s/>]/.test(text[at + mark.length] ?? ">") ? " " : "",
  )
}

/** A page's or a source file's text as it may leave. */
export function cleanerFor(ctx: Ctx, roots: readonly string[] = []): Cleaner {
  const folders = withoutFolders(ctx, roots)
  return (text) => folders(withoutMarks(withoutDraftMark(withoutPackNotes(text))))
}

/** Every text in a value, cleaned; pictures inside it stay as they are. */
export function cleaned<T>(value: T, clean: Cleaner): T {
  if (typeof value === "string") return (value.startsWith("data:") ? value : clean(value)) as T
  if (Array.isArray(value)) return value.map((each) => cleaned(each, clean)) as T
  if (typeof value !== "object" || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, each]) => [key, cleaned(each, clean)]),
  ) as T
}
