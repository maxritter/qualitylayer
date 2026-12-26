// What never leaves this computer, taken out of every text that does: the marks that tie a page to
// repository files, the names of recorded pictures, the packer's notes and folders of this computer.

import type { Ctx } from "../../ctx.ts"

/** ` data-ql-code="src/a.ts"`, and the same for a recorded picture's file name. The picture stays. */
const FILE_MARKS =
  /\sdata-ql-(?:code|evidence)(?:\s*=\s*(?:"[^"]*"|'[^']*'|\{[^}]*\}|[^\s"'>{]+))?(?=[\s/>])/gi
/** What the packer could not include, by file name. */
const PACK_NOTES = /<!--\s*ql:pack\b[\s\S]*?-->/g
/** The Library artifact a draft was made from: a name that means nothing elsewhere. */
const DRAFT_ON = /<meta\s[^>]*\bql:draft-on\b[^>]*>\s*/gi

/** The rest of a path after a known folder, up to what ends it in text, HTML, CSS or a script. */
const TAIL = String.raw`[^\s"'\x60<>()\[\]{},;&|]*`
/** Anyone's home folder. `/home/` alone is also a web address, so it needs a folder people keep code in. */
const HOMES = [
  String.raw`(?<![\w.])/Users/[\w.-]+/${TAIL}`,
  String.raw`(?<![\w.])/home/[\w.-]+/(?:repos?|src|code|work|projects?|dev|\.)${TAIL}`,
  String.raw`\b[A-Za-z]:\\{1,2}Users\\{1,2}[\w.-]+\\${TAIL}`,
]
const HERE = "[path]"

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)

export type Cleaner = (text: string) => string

/** Takes folders of this computer out of a text: the person's home, QualityLayer's and `roots`. */
export function withoutFolders(ctx: Ctx, roots: readonly string[] = []): Cleaner {
  const known = [ctx.env.get("HOME"), ctx.env.get("USERPROFILE"), ctx.home, ...roots]
    .filter((path): path is string => path !== undefined && path.length > 4)
    .sort((a, b) => b.length - a.length)
    .map((path) => `${literal(path)}(?![\\w-])${TAIL}`)
  const folders = new RegExp([...known, ...HOMES].join("|"), "g")
  return (text) => text.replace(folders, HERE)
}

/** A page's or a source file's text as it may leave. */
export function cleanerFor(ctx: Ctx, roots: readonly string[] = []): Cleaner {
  const folders = withoutFolders(ctx, roots)
  return (text) =>
    folders(text.replace(PACK_NOTES, "").replace(DRAFT_ON, "").replace(FILE_MARKS, ""))
}
