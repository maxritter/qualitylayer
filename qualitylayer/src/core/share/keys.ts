// Whether what leaves holds something that looks like a key. It is told, not removed: only the person
// knows whether `sk_live_…` on a design is a sample. The key itself is never repeated.

import { knownKeyIn } from "../need/key.ts"
import { maskKey } from "../redaction.ts"

/** A picture or font inside the text is random letters and holds no key. */
const INLINE_DATA = /data:[\w.+/-]+;base64,[A-Za-z0-9+/=]+/g

export function keyWarning(texts: readonly { name: string; text: string }[]): string | undefined {
  const found = texts.flatMap(({ name, text }) => {
    const key = knownKeyIn(text.replace(INLINE_DATA, ""))
    return key === null ? [] : [`${maskKey(key)} in ${name}`]
  })
  if (found.length === 0) return undefined
  const more = found.length > 3 ? ` and ${found.length - 3} more places` : ""
  return `This looks like a key: ${found.slice(0, 3).join(", ")}${more}. Take it out before you share, or make sure it is only a sample.`
}
