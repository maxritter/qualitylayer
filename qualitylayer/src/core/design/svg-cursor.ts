// A reading position in an SVG source, with the few reads the strict wireframe parser needs.

const NAME_CHAR_RE = /[a-zA-Z0-9_.:-]/
const NAME_START_RE = /[a-zA-Z_:]/
const SPACE_RE = /\s/

export type SvgCursor = { src: string; i: number }

/** Why a drawing is not accepted; `validateWireframeSvg` turns it into its answer. */
export class SvgRefusal extends Error {}

export function refuse(reason: string): never {
  throw new SvgRefusal(reason)
}

export const atEnd = (st: SvgCursor): boolean => st.i >= st.src.length

/** Steps over `token` when it comes next. */
export function take(st: SvgCursor, token: string): boolean {
  if (!st.src.startsWith(token, st.i)) return false
  st.i += token.length
  return true
}

export function skipSpaces(st: SvgCursor): void {
  while (!atEnd(st) && SPACE_RE.test(st.src[st.i] ?? "")) st.i += 1
}

export function readName(st: SvgCursor): string | null {
  const first = st.src[st.i] ?? ""
  if (!NAME_START_RE.test(first)) return null
  const start = st.i
  st.i += 1
  while (!atEnd(st) && NAME_CHAR_RE.test(st.src[st.i] ?? "")) st.i += 1
  return st.src.slice(start, st.i)
}

/** Everything up to `mark`, which stays unread; all that is left when it never comes. */
export function readUntil(st: SvgCursor, mark: string): string {
  const found = st.src.indexOf(mark, st.i)
  const end = found < 0 ? st.src.length : found
  const text = st.src.slice(st.i, end)
  st.i = end
  return text
}
